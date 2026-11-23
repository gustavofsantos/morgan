//! Each core component kind has a tools entry, and each tool an entry names is registered, so a
//! new kind cannot be half added (#153).

use morgan_core::components::COMPONENTS;

use crate::components::{COMPONENT_TOOLS, component_tools};
use crate::registry::{Actor, Caller, Registry};

#[test]
fn every_core_kind_has_one_tools_entry_and_the_reverse() {
    for spec in COMPONENTS {
        let entries = COMPONENT_TOOLS
            .iter()
            .filter(|entry| entry.kind == spec.kind)
            .count();
        assert_eq!(entries, 1, "{}", spec.name);
        assert!(component_tools(spec.name).is_some());
    }
    assert_eq!(COMPONENT_TOOLS.len(), COMPONENTS.len());
    assert!(component_tools("whiteboard-video").is_none());
}

#[test]
fn every_component_tool_is_registered() {
    let registry = Registry::standard();
    for entry in COMPONENT_TOOLS {
        for name in entry.tools {
            assert!(
                registry.tool(&Caller::new(Actor::agent()), name).is_some(),
                "{name}"
            );
        }
    }
}
