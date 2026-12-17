data "aws_region" "current" {}

resource "aws_cloudwatch_log_group" "rpc" {
  name              = "/gridpay/${var.name}/soroban-rpc"
  retention_in_days = var.log_retention_days
  kms_key_id        = var.kms_key_arn

  tags = {
    Name    = "${var.name}-logs"
    Network = var.network
  }
}

resource "aws_iam_role" "rpc" {
  name_prefix = "${var.name}-rpc-"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Principal = {
          Service = "ec2.amazonaws.com"
        }
        Action = "sts:AssumeRole"
      }
    ]
  })

  tags = {
    Name    = "${var.name}-role"
    Network = var.network
  }
}

resource "aws_iam_role_policy" "rpc_logs" {
  name = "${var.name}-cw-logs"
  role = aws_iam_role.rpc.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "logs:DescribeLogStreams"
        ]
        Resource = "${aws_cloudwatch_log_group.rpc.arn}:*"
      }
    ]
  })
}

resource "aws_iam_instance_profile" "rpc" {
  name_prefix = "${var.name}-rpc-"
  role        = aws_iam_role.rpc.name
}

# Internal ALB security group: HTTPS (443) ONLY from inside the VPC CIDR.
resource "aws_security_group" "alb" {
  name_prefix = "${var.name}-alb-"
  description = "Internal HTTPS load balancer for Soroban RPC"
  vpc_id      = var.vpc_id

  ingress {
    description = "Soroban RPC HTTPS from VPC only"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }

  tags = {
    Name    = "${var.name}-alb-sg"
    Network = var.network
  }
}

# Soroban RPC node security group: RPC (8000) ONLY from ALB SG; admin/metrics (8001) from VPC.
resource "aws_security_group" "rpc" {
  name_prefix = "${var.name}-rpc-"
  description = "Soroban RPC Auto Scaling Group instances"
  vpc_id      = var.vpc_id

  ingress {
    description     = "Soroban RPC from internal ALB only"
    from_port       = 8000
    to_port         = 8000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  ingress {
    description = "Admin/metrics from VPC only"
    from_port   = 8001
    to_port     = 8001
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }

  egress {
    description = "Stellar network peers, history archives, and CloudWatch Logs"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"] # tflint/checkov: required to reach public Stellar peers and AWS APIs
  }

  tags = {
    Name    = "${var.name}-rpc-sg"
    Network = var.network
  }
}

resource "aws_security_group_rule" "alb_to_rpc" {
  type                     = "egress"
  description              = "Forward HTTPS-terminated traffic from ALB to Soroban RPC instances"
  from_port                = 8000
  to_port                  = 8000
  protocol                 = "tcp"
  security_group_id        = aws_security_group.alb.id
  source_security_group_id = aws_security_group.rpc.id
}

resource "aws_lb" "rpc" {
  name_prefix                = "gprpc-"
  internal                   = true
  load_balancer_type         = "application"
  security_groups            = [aws_security_group.alb.id]
  subnets                    = var.subnet_ids
  drop_invalid_header_fields = true

  tags = {
    Name    = "${var.name}-alb"
    Network = var.network
  }
}

resource "aws_lb_target_group" "rpc" {
  name_prefix = "gprpc-"
  port        = 8000
  protocol    = "HTTP"
  target_type = "instance"
  vpc_id      = var.vpc_id

  health_check {
    enabled             = true
    path                = "/health"
    port                = "traffic-port"
    protocol            = "HTTP"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
  }

  tags = {
    Name    = "${var.name}-tg"
    Network = var.network
  }
}

# Strictly HTTPS with TLS 1.3 security policy — zero plaintext HTTP listeners.
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.rpc.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = var.acm_certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.rpc.arn
  }
}

resource "aws_launch_template" "rpc" {
  name_prefix   = "${var.name}-rpc-"
  image_id      = var.ami_id
  instance_type = var.instance_type
  ebs_optimized = true

  iam_instance_profile {
    name = aws_iam_instance_profile.rpc.name
  }

  vpc_security_group_ids = [aws_security_group.rpc.id]

  monitoring {
    enabled = true
  }

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  block_device_mappings {
    device_name = "/dev/xvda"

    ebs {
      volume_size           = var.root_volume_size_gb
      volume_type           = "gp3"
      encrypted             = true
      kms_key_id            = var.kms_key_arn
      delete_on_termination = true
    }
  }

  block_device_mappings {
    device_name = "/dev/xvdf"

    ebs {
      volume_size           = var.ledger_volume_size_gb
      volume_type           = "gp3"
      encrypted             = true
      kms_key_id            = var.kms_key_arn
      delete_on_termination = true
    }
  }

  user_data = base64encode(<<-EOT
    #!/bin/bash
    set -euo pipefail
    docker run -d --restart=always --name soroban-rpc \
      --log-driver=awslogs \
      --log-opt awslogs-region=${data.aws_region.current.name} \
      --log-opt awslogs-group=${aws_cloudwatch_log_group.rpc.name} \
      --log-opt awslogs-create-group=false \
      -p 8000:8000 -p 8001:8001 ${var.rpc_image}
  EOT
  )

  tag_specifications {
    resource_type = "instance"
    tags = {
      Name    = var.name
      Network = var.network
    }
  }

  tag_specifications {
    resource_type = "volume"
    tags = {
      Name    = "${var.name}-ebs"
      Network = var.network
    }
  }
}

resource "aws_autoscaling_group" "rpc" {
  name_prefix               = "${var.name}-asg-"
  vpc_zone_identifier       = var.subnet_ids
  min_size                  = var.min_size
  max_size                  = var.max_size
  desired_capacity          = var.desired_capacity
  health_check_type         = "ELB"
  health_check_grace_period = 120
  target_group_arns         = [aws_lb_target_group.rpc.arn]

  launch_template {
    id      = aws_launch_template.rpc.id
    version = "$Latest"
  }

  lifecycle {
    create_before_destroy = true

    precondition {
      condition     = var.network != "mainnet" || var.min_size >= 2
      error_message = "Production (mainnet) Soroban RPC ASG must have min_size >= 2 across multiple AZs."
    }

    precondition {
      condition     = var.desired_capacity >= var.min_size && var.desired_capacity <= var.max_size
      error_message = "desired_capacity must be between min_size and max_size."
    }
  }

  tag {
    key                 = "Name"
    value               = var.name
    propagate_at_launch = true
  }

  tag {
    key                 = "Network"
    value               = var.network
    propagate_at_launch = true
  }
}
