variable "name" {
  description = "Resource name prefix for the Soroban RPC cluster"
  type        = string
}

variable "vpc_id" {
  description = "VPC ID where the Soroban RPC ASG and internal ALB are deployed"
  type        = string
}

variable "vpc_cidr" {
  description = "VPC CIDR block permitted to reach the internal HTTPS RPC endpoint and metrics port"
  type        = string
}

variable "subnet_ids" {
  description = "Private subnet IDs across at least two Availability Zones for HA deployment"
  type        = list(string)

  validation {
    condition     = length(var.subnet_ids) >= 2
    error_message = "subnet_ids must contain at least 2 subnets across distinct Availability Zones."
  }
}

variable "instance_type" {
  description = "Instance type with local NVMe (i4i/i3en family recommended)"
  type        = string
  default     = "i4i.2xlarge"
}

variable "ami_id" {
  description = "AMI with Docker; supplied by the operator"
  type        = string
}

variable "network" {
  description = "Stellar network target (testnet or mainnet)"
  type        = string
  default     = "testnet"

  validation {
    condition     = contains(["testnet", "mainnet"], var.network)
    error_message = "network must be testnet or mainnet."
  }
}

variable "rpc_image" {
  description = "Soroban RPC container image pinned to a release tag or digest"
  type        = string
  default     = "stellar/stellar-rpc:22.0.0"
}

variable "acm_certificate_arn" {
  description = "ACM certificate ARN for TLS 1.3 termination on the internal ALB"
  type        = string

  validation {
    condition     = can(regex("^arn:aws:acm:", var.acm_certificate_arn))
    error_message = "acm_certificate_arn must be a valid AWS ACM certificate ARN."
  }
}

variable "kms_key_arn" {
  description = "KMS key ARN used to encrypt EBS volumes and CloudWatch logs"
  type        = string
}

variable "min_size" {
  description = "Minimum number of Soroban RPC nodes in the Auto Scaling Group (must be >= 2 on mainnet)"
  type        = number
  default     = 2

  validation {
    condition     = var.min_size >= 1
    error_message = "min_size must be at least 1."
  }
}

variable "max_size" {
  description = "Maximum number of Soroban RPC nodes in the Auto Scaling Group"
  type        = number
  default     = 4

  validation {
    condition     = var.max_size >= 1
    error_message = "max_size must be at least 1."
  }
}

variable "desired_capacity" {
  description = "Desired number of Soroban RPC nodes in the Auto Scaling Group"
  type        = number
  default     = 2

  validation {
    condition     = var.desired_capacity >= 1
    error_message = "desired_capacity must be at least 1."
  }
}

variable "log_retention_days" {
  description = "CloudWatch log retention period in days for Soroban RPC logs"
  type        = number
  default     = 90
}

variable "root_volume_size_gb" {
  description = "Encrypted root EBS volume size in GiB"
  type        = number
  default     = 100
}

variable "ledger_volume_size_gb" {
  description = "Encrypted ledger data EBS volume size in GiB"
  type        = number
  default     = 500
}
