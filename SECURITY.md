# Security and privacy

- Keep this repository private until the owner chooses otherwise.
- Never commit real People/ProducerVerse data, runtime exports, logs, tokens, browser profiles, signing certificates, or recovered installer ZIPs.
- The local server must remain loopback-only unless authentication, authorization, TLS, and a threat model are added.
- Port 8080 is reserved for Octobill and must not be inspected, signaled, or changed.
- File access must remain constrained to explicitly configured roots with canonical-path validation.
- Shared metadata must reject absolute machine-local paths.
- Do not enable Pro Tools/plugin writes without an explicit supported SDK capability and test coverage.
- Report a suspected leak by removing access, rotating affected credentials, preserving evidence privately, and notifying the owner/Obi directly. Do not open a public issue containing sensitive data.
