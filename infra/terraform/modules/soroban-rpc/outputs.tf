output "rpc_url" {
  description = "Internal HTTPS endpoint for Soroban RPC terminated with TLS 1.3 on the ALB"
  value       = "https://${aws_lb.rpc.dns_name}"
}

output "alb_dns_name" {
  description = "DNS name of the internal Soroban RPC Application Load Balancer"
  value       = aws_lb.rpc.dns_name
}

output "alb_arn" {
  description = "ARN of the internal Soroban RPC Application Load Balancer"
  value       = aws_lb.rpc.arn
}

output "alb_security_group_id" {
  description = "Security group ID attached to the internal Soroban RPC ALB"
  value       = aws_security_group.alb.id
}

output "rpc_security_group_id" {
  description = "Security group ID attached to Soroban RPC EC2 instances for downstream least-privilege rules"
  value       = aws_security_group.rpc.id
}

output "autoscaling_group_name" {
  description = "Name of the multi-AZ Soroban RPC Auto Scaling Group"
  value       = aws_autoscaling_group.rpc.name
}
