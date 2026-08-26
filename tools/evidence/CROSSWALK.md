# Homelessness claim-verb crosswalk (canonical)

The registered metric families are `housed`, `permanently_housed`,
`sheltered`, `moved_indoors`, `retained`, `returned`, `served`, `spent`,
`built`, and `other`. Exact equality between registered families is equivalent,
except that `other` remains a manual review bucket. No unregistered synonym is
silently treated as an equivalent.

| relationship | judgment | rationale |
|---|---|---|
| `moved_indoors` vs `housed` | FORBIDDEN | An Inside Safe hotel placement is not permanent housing. |
| `sheltered` vs `permanently_housed` | FORBIDDEN | Interim shelter is not a permanent-housing outcome. |
| `served` vs `housed` | FORBIDDEN | Contact is not an outcome. |
| `spent` vs any outcome verb | FORBIDDEN | Spending is an input and cannot establish an outcome. |
| `permanently_housed` → `housed` | one-way subset | A `permanently_housed` figure may support a `housed` claim, never the reverse. |

`compatible(claimVerb, datasetAllowedVerbs)` returns `compatible` for an exact
registered-family match or the permitted one-way subset; `incompatible` for a
FORBIDDEN conflation or the forbidden reverse of the subset; and
`needs_review` when the relationship is not decided here. Unknown verbs always
return `needs_review`, never `compatible`.
