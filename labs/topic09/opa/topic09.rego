package topic09.authz

import rego.v1

default allow := false

allow if {
	"platform-admin" in input.subject.roles
}

allow if {
	"reader" in input.subject.roles
	input.action == "read"
	input.resource.owner == input.subject.username
}

allow if {
	"reader" in input.subject.roles
	input.action == "read"
	input.resource.ref in data.relationships[input.subject.username]
}

allow if {
	"operator" in input.subject.roles
	input.action in {"read", "write"}
	data.zones[input.resource.service] == input.subject.zone
}
