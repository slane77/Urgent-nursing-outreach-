# Personal template lists

The `user_profiles.own_templates_only` preference limits the template library and
all contact/candidate template pickers to `templates.created_by = user.id`.
The preference is off for existing accounts unless enabled individually, so
legacy shared templates remain available to other users.

This controls the displayed list; it does not replace the existing database
access policies. Unowned legacy templates are excluded from a personal list.
Do not infer or reassign their authorship from who sent or edited them.

New and duplicated templates explicitly record the signed-in creator. The
database default also records `auth.uid()` when an older client omits the field.
Template loads discard stale responses after an account change and clear any
contact or candidate selection that is no longer visible.

Scott's account uses the personal list. Three new templates named
`HCP | Short PDF intro | Adults`, `CYP`, and `All ages` contain the short PDF
introductions. The earlier shared templates are retained without ownership
changes. Attach the commissioning guide in the preview before sending.

Validation: `node --test tests/template-ownership.test.mjs tests/outreach-greetings.test.mjs`.
