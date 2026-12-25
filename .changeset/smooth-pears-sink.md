---
'astro-pdf': major
---

Changed the way that outputs are specified in `PageOptions`. `astro-pdf` can now generate multiple outputs for the same loaded page, and can generate both PDFs and screenshots.

TODO other changesets:

- no more default path, path handling changes (todo)
- throwOnFail defaults to true
- change default maxConcurrent
- change how maxRetries works
- changes to ServerOutput, base handling
