package topic09.authz

import rego.v1

policy_version := "v1"

valid_actions := {"read", "write", "admin"}

default allow := false

allow if {
	is_platform_admin
}

allow if {
	is_reader_owner
}

allow if {
	is_reader_relationship
}

allow if {
	is_operator_in_zone
}

is_platform_admin if {
	"platform-admin" in input.subject.roles
	input.action in valid_actions
}

is_reader_owner if {
	"reader" in input.subject.roles
	input.action == "read"
	is_string(input.subject.username)
	input.subject.username != ""
	input.resource.owner == input.subject.username
}

is_reader_relationship if {
	"reader" in input.subject.roles
	input.action == "read"
	is_string(input.subject.username)
	input.subject.username != ""
	input.resource.ref in data.relationships[input.subject.username]
}

is_operator_in_zone if {
	"operator" in input.subject.roles
	input.action in {"read", "write"}
	is_string(input.subject.zone)
	input.subject.zone != ""
	data.zones[input.resource.service] == input.subject.zone
}

default reason := "policy_deny"

reason := "platform_admin" if {
	is_platform_admin
} else := "reader_owner" if {
	is_reader_owner
} else := "reader_relationship" if {
	is_reader_relationship
} else := "operator_zone" if {
	is_operator_in_zone
}

decision := {
	"allow": allow,
	"reason": reason,
	"policy_version": policy_version,
}
