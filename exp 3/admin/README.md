# Admin Access Setup

Admin access is disabled until both `ADMIN_USERNAME` and `ADMIN_PASSWORD_HASH` are set. No default administrator or plaintext password is stored in the project.

From the `ex 3` directory, configure the account and start the server:

```sh
export ADMIN_USERNAME='admin@example.com'
export ADMIN_PASSWORD_HASH="$(npm run --silent admin:hash)"
npm start
```

The hash command prompts for a password without displaying it. Use at least 12 characters. The generated salted `scrypt` hash is captured in `ADMIN_PASSWORD_HASH`; the password itself is not saved. Keep the hash in your deployment's secret/environment configuration, not in source control.

Open `http://localhost:3000/` for the integrated Admin sign-in entry, or use `/admin/login`. The existing customer designer remains available at `/designer`; signing out returns there. The dashboard route requires a valid admin session. Sessions use an HttpOnly, SameSite=Strict cookie and expire after eight hours; production cookies are Secure when `NODE_ENV=production`.

Customer and design records use the main `ex 2/data/library-customers.json` file. Customer create, update, and delete events are recorded in `data/alter.json`; bulk deletion records each customer and a summary event. The customer designer displays activity for a loaded customer, and a customer-specific view can be opened with `/?customerId=CUST-1001`. Admin operations are available under `/api/admin` and require the admin session.
