# Platform Owner quick guide

## First-time owner setup
1. Start the server with your private `APP_SECRET` and `OWNER_SETUP_KEY` environment variables.
2. Open `/docs` and run `POST /api/platform/setup` once with the setup key, a platform-owner username, and a strong password (minimum 12 characters).
3. Open `/` and sign in with that platform-owner username/password. The app redirects to `/owner`.

## Registering a customer business
1. In Owner Panel, enter the customer's business name.
2. Create a unique admin username and temporary password (minimum 12 characters).
3. Choose `Cold Store + Ice Factory` for businesses operating both from one admin panel.
4. Choose the subscription plan and optional expiry date.
5. Give the admin credentials to the customer privately. The customer signs in from `/`.

## Ongoing owner controls
- Use Activate/Suspend to control tenant access.
- Use Reset password to issue a new temporary business-admin password.
- Plan and expiry can be updated through `PATCH /api/platform/businesses/{business_id}` in `/docs`.

## Important
The platform owner is the software provider, not a tenant's factory/cold-store owner. Each tenant's business admin manages both operations and its own operational records. Back up the database before upgrades. Do not expose the app publicly until production security, backup, and remaining ERP milestones are completed.
