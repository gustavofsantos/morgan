//! Between a YAML text and an automation.

use morgan_issues_model::Automation;

/// # Errors
/// What is wrong with the text, and where.
pub fn parse(yaml: &str) -> Result<Automation, String> {
    serde_saphyr::from_str(yaml).map_err(|error| error.to_string())
}

/// # Errors
/// When the automation cannot be written as YAML.
pub fn write(automation: &Automation) -> Result<String, String> {
    serde_saphyr::to_string(automation).map_err(|error| error.to_string())
}
