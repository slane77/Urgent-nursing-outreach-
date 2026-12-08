# HCP recipient age remits

The recipient's age remit is separate from the organisation, service pathway, previous campaign and outreach eligibility. The four values are `adult`, `cyp`, `all_ages` and `unconfirmed`. A generic CHC, brokerage, mental health or LD address does not establish an age range.

The initial review uses recorded mailbox wording, role, service/team name and existing specific audience labels. A specific CYP or adult mailbox/role takes precedence over a wider all-age department. Conflicting evidence stays unconfirmed. Selected notes were reviewed individually; broad marketing copy is not classification evidence. These are classifications from existing records, not independently verified current mandates.

Apply `sql/20261208_hcp_age_audiences.sql` before deploying the UI. The retrospective contact assignments are kept in the private database, not in this repository. Every assignment has evidence and a review timestamp. The classifier is a pure helper; it does not automatically relabel future imports or send messages.

Database and Compose expose **Recipient age remit** filters. **All ages** means explicitly recorded all-age coverage; **Any age / includes unconfirmed** removes the age filter. Saved database views retain the filter. Contact details show the evidence and allow a correction with an explanation. The final email review shows the age breakdown and warns when recipients differ from the three short HCP template labels.

Age assignment does not change existing status, protection, CQC or procurement holds. Selected recipients are checked again for the chosen age filter and existing eligibility before opening the preview. The send worker retains its existing eligibility enforcement.

Validation: classification and targeting tests cover specialist mailboxes, ambiguous names, conflicts, unknown recipients, exact filters, template warnings and protected/held recipients. Existing greeting, template ownership, PDF, preview and self-test tests also pass.
