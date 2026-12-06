# Offline local configuration check

After preparing `client/.env` and `server/.env` for a development environment,
run from the repository root with Node 24:

```sh
node ops/check-local-config.mjs
```

It reads the two local files and, if needed, the local Firebase Admin
service-account fallback. It reports setting names, not values. It makes no
network requests, starts no processes and changes no configuration or files.

The checker reports missing required settings, basic URL and MongoDB database
target errors, identical recognized core/social targets (including reordered
direct TCP seeds and omitted default MongoDB ports), differing Firebase
project IDs, incomplete enforced challenge configuration, and common local
port/proxy mistakes. It warns about destructive-development flags, external API
endpoints, potential direct/SRV MongoDB aliases, and Vite override files. Exit status 1 means errors were found;
warnings alone do not fail the check.

This is a configuration-file check, not a security or connectivity guarantee.
It does not verify private keys, provider permissions, ownership, availability,
DNS/SRV resolution or other database alias equivalence, actual production isolation, shell environment
overrides or all Vite mode overrides. Use separate development services and
credentials; never copy production secrets to get the checker to pass.
Review [BOT-PROTECTION.md](BOT-PROTECTION.md) if enabling optional defenses.

Run the isolated tests with:

```sh
node --test ops/check-local-config.test.mjs
```

To verify the actual committed environment templates, bootstrap behavior and
offline checker together (using temporary directories and synthetic settings):

```sh
node --test ops/setup-local.test.mjs ops/check-local-config.test.mjs ops/local-bootstrap-integration.test.mjs
```
