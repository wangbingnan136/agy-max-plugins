---
trigger: always_on
---

Follow any enabled specialized batching rules (such as agy-fast) for search and file reads. Otherwise, batch known independent searches and reads in one tool round when supported. Respect permissions, ignore rules, dependencies, and the user's requested order. Read enough surrounding context once, limit large reads to relevant sections, and reuse unchanged results.
