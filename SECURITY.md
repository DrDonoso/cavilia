# Security policy

Cavilia is a self-hosted application that stores private notes, voice recordings and their transcripts, and lets people share backlogs. A vulnerability could expose what someone wrote or said in private, so reports are taken seriously.

## Supported versions

Only the latest release is supported: the `drdonoso/cavilia:latest` image, which is also the newest date tag (for example `20261230`). Fixes ship as a new release. There are no backports to older tags.

## Reporting a vulnerability

**Please do not open a public issue or pull request for security problems.**

Report them privately through GitHub's private vulnerability reporting:

1. Open the [vulnerability report form](https://github.com/DrDonoso/cavilia/security/advisories/new), also reachable from the repository's **Security** tab with **Report a vulnerability**.
2. Describe the problem and submit it. The report stays private between you and the maintainer.

If you can't use the form, contact [@DrDonoso](https://github.com/DrDonoso) through the contact details on their GitHub profile, and share the details only once you have a private channel.

Please include:

- the affected version, shown at the bottom of the sidebar and in **Settings → Help and version**;
- steps to reproduce, ideally a minimal proof of concept;
- the impact: what an attacker could read, change or disrupt, and the access they need (anonymous visitor, account holder, member of a shared backlog or administrator);
- any suggested fix or mitigation.

**Never include real notes, recordings, transcripts, credentials, session cookies or backups.** Reproduce the problem with made-up content on your own instance.

Expect an initial response within 7 days. Cavilia follows coordinated disclosure: the maintainer confirms the problem, keeps you informed, releases a fix and then publishes a security advisory that credits you, unless you prefer otherwise. Please keep the details private until the fix is released, and allow a reasonable time for it.

## Scope

**In scope:**

- Authentication and sessions: passwords, Google sign-in, invitations, the first-run creation of the administrator, sessions and cookies.
- Access between accounts: reaching someone else's private captures, notes or recordings through the app, even as an administrator, or doing more in a shared backlog than the owner, editor or reader role allows.
- Cross-site request forgery.
- Uploads: audio validation, file storage and downloads, and size limits.
- The optional AI processing, such as another person's content reaching your private prompts.
- Exposure of private content through the API, the interface, caches or logs.
- Injection and path traversal: SQL, HTML or script, headers and file paths.
- The container image, the Compose files and the CI workflows in this repository.

**Out of scope:**

- Deployments that ignore the [recommendations below](#hardening-a-deployment).
- Access to stored data by someone who controls the host, the database, the volumes or the backups. Cavilia doesn't encrypt them.
- Denial of service that requires very large resources, such as volumetric attacks.
- Social engineering, phishing and physical access.
- Issues in third-party services such as Google, the configured AI providers, the SMTP server, GitHub or Docker Hub: report them to the vendor. Vulnerable dependencies without an exploitable path in Cavilia belong upstream.
- The [public demo](https://demo.cavilia.drdonoso.com), which runs entirely in the browser with sample content.

## Hardening a deployment

- **Create the administrator first.** The first person to complete the setup wizard becomes the administrator, so keep a new installation unreachable for everyone else until then.
- **Use HTTPS** and set `PUBLIC_URL` to that origin. Cookies are only marked as secure when it starts with `https://`.
- **Set two different long random values** for `POSTGRES_PASSWORD` and `SECRET_KEY`.
- **Publish only the application**, through the reverse proxy. Keep PostgreSQL and Speaches inside the Compose network.
- **Limit traffic at the edge** for internet-facing instances. Cavilia throttles password attempts by account and known browser, not IP. A proxy limit can additionally cover requests spread across many accounts. Only trust forwarded addresses from known proxies.
- **Protect recovery links like passwords.** Set `PUBLIC_URL` to the correct HTTPS origin, use a trusted SMTP relay and verify the recipient's identity before sharing a manual link. Keep links, request bodies and cookies out of logs. See [passwords and recovery](README.md#passwords-and-recovery) for the administrator's local recovery command.
- **Choose AI providers you trust.** [Privacy and security](README.md#privacy-and-security) explains what each one receives.
