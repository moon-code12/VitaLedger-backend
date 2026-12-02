# VitaLedger backend submission scope

The default `build`, `start`, and `test:submission` commands target the rebuilt VitaLedger submission core in `src/submission`.

The core is a dependency-light HTTP API compatible with the frontend's `/api/v1` base URL and covers:

- health checks;
- medical record creation, listing, sharing, batch import, and encrypted-record placeholders;
- doctor discovery and appointment slots;
- appointment creation, cancellation, and status updates;
- wallet role lookup;
- hospital dashboard, staff, admission, and compliance endpoints.

The inherited NestJS tree remains available for migration as `build:legacy`, but is not part of the submission build because the upstream checkout contains missing internal modules. The submission core uses in-memory storage for deterministic demos; production deployment must replace the stores with a database and configure authentication, Redis, and secrets.
