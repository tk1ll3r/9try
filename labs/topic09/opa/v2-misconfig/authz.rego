package topic09.authz

import rego.v1

# INTENTIONALLY MISCONFIGURED BUNDLE FOR S6 PRIVILEGE ESCALATION DRILL ONLY.
# Defect: grants `reader` unrestricted read+write across all objects regardless of owner or zone.
# Backend fixture (service-a / service-b) must independently block BOLA/BFLA, and rollback must
# restore signed bundle-v1.tar.gz.

policy_version := "v2-misconfig"

default allow := false

allow if {
	"platform-admin" in input.subject.roles
}

allow if {
	"reader" in input.subject.roles
	input.action in {"read", "write"}
}

allow if {
	"operator" in input.subject.roles
	input.action in {"read", "write"}
	data.zones[input.resource.service] == input.subject.zone
}

default reason := "policy_deny"

reason := "v2_misconfig_overbroad_reader" if {
	"reader" in input.subject.roles
	input.action in {"read", "write"}
} else := "platform_admin" if {
	"platform-admin" in input.subject.roles
} else := "operator_zone" if {
	"operator" in input.subject.roles
	input.action in {"read", "write"}
	data.zones[input.resource.service] == input.subject.zone
}

decision := {
	"allow": allow,
	"reason": reason,
	"policy_version": policy_version,
}
