package topic09.authz_test

import data.topic09.authz
import rego.v1

test_default_deny_empty_input if {
	not authz.allow with input as {}
	authz.decision.reason == "policy_deny"
	authz.decision.policy_version == "v1"
}

test_default_deny_unknown_role if {
	not authz.allow with input as {
		"subject": {"username": "eve", "roles": ["guest"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}

test_reader_allows_own_object_read if {
	authz.allow with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
	authz.decision.reason == "reader_owner" with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}

test_reader_allows_relationship_read if {
	authz.allow with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-b", "id": "28", "ref": "service-b:28", "owner": "bob"},
	}
	authz.decision.reason == "reader_relationship" with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-b", "id": "28", "ref": "service-b:28", "owner": "bob"},
	}
}

test_reader_denied_write_even_on_own_object if {
	not authz.allow with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "write",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}

test_reader_denied_other_object if {
	not authz.allow with input as {
		"subject": {"username": "mallory", "roles": ["reader"], "zone": "zone-a"},
		"action": "read",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}

test_reader_denied_admin_action if {
	not authz.allow with input as {
		"subject": {"username": "alice", "roles": ["reader"], "zone": "zone-a"},
		"action": "admin",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}

test_operator_allows_same_zone_read_and_write if {
	authz.allow with input as {
		"subject": {"username": "bob", "roles": ["operator"], "zone": "zone-b"},
		"action": "write",
		"resource": {"service": "service-b", "id": "27", "ref": "service-b:27", "owner": "bob"},
	}
	authz.decision.reason == "operator_zone" with input as {
		"subject": {"username": "bob", "roles": ["operator"], "zone": "zone-b"},
		"action": "read",
		"resource": {"service": "service-b", "id": "28", "ref": "service-b:28", "owner": "alice"},
	}
}

test_operator_denied_cross_zone if {
	not authz.allow with input as {
		"subject": {"username": "bob", "roles": ["operator"], "zone": "zone-b"},
		"action": "read",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
	not authz.allow with input as {
		"subject": {"username": "bob", "roles": ["operator"], "zone": "zone-b"},
		"action": "write",
		"resource": {"service": "service-a", "id": "18", "ref": "service-a:18", "owner": "bob"},
	}
}

test_operator_denied_admin_action if {
	not authz.allow with input as {
		"subject": {"username": "bob", "roles": ["operator"], "zone": "zone-b"},
		"action": "admin",
		"resource": {"service": "service-b", "id": "27", "ref": "service-b:27", "owner": "bob"},
	}
}

test_platform_admin_allows_all_valid_actions if {
	authz.allow with input as {
		"subject": {"username": "lab-admin", "roles": ["platform-admin"], "zone": "zone-a"},
		"action": "admin",
		"resource": {"service": "service-b", "id": "27", "ref": "service-b:27", "owner": "bob"},
	}
	authz.decision.reason == "platform_admin" with input as {
		"subject": {"username": "lab-admin", "roles": ["platform-admin"], "zone": "zone-a"},
		"action": "write",
		"resource": {"service": "service-b", "id": "27", "ref": "service-b:27", "owner": "bob"},
	}
}

test_platform_admin_denied_unknown_action if {
	not authz.allow with input as {
		"subject": {"username": "lab-admin", "roles": ["platform-admin"], "zone": "zone-a"},
		"action": "drop_table",
		"resource": {"service": "service-a", "id": "17", "ref": "service-a:17", "owner": "alice"},
	}
}
