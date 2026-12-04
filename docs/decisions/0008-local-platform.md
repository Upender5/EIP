# Stage 10 local platform and deployment

EIP needs a browser view for repository evidence, workflow runs and engineering decisions. The dashboard serves the same local TypeScript services used by the CLI. It uses Node's HTTP server and static HTML, CSS and JavaScript. The existing CLI remains the entry point for actions that change files or publish to GitHub.

| Case   | Acceptance                                                                        |
| ------ | --------------------------------------------------------------------------------- |
| S10-1  | Dashboard works with keyboard input, narrow screens and empty or failed responses |
| S10-2  | Same-origin JSON API validates requests, fails safely and bounds repository work  |
| S10-3  | Show repository inventory and technology evidence with completeness               |
| S10-4  | Show saved workflow status, task attempts and durations                           |
| S10-5  | Show comparison scores, uncertainty, lifecycle evidence and provenance            |
| S10-6  | Authenticate local users and enforce role plus explicit project grants            |
| S10-7  | Build and run a non-root container with the dashboard and CLI                     |
| S10-8  | Validate Compose configuration, loopback publishing and read-only mounts          |
| S10-9  | Evaluate an optional AWS deployment from published pricing and requirements       |
| S10-10 | Record cost, security and operating gates for any cloud release                   |

The first platform runs on loopback with no external scripts, hosted database or new dependencies. Local operators manage user records in a separately stored configuration file. A user holds a random credential. The config stores its SHA-256 digest, role and project grants. The service loads config on startup, so restart after changing grants or revoking a credential. The browser holds the token only in memory. A reviewer can read authorized workflow and recommendation details. Viewers can read analysis for their assigned projects. The API provides read-only views for both roles.

Project directories and report files are selected by the operator. The API takes a project ID and view name, and resolves them using that config. It never accepts a filesystem path from a browser. Recommendations are evaluated from a configured questionnaire and bundled evidence. Private project memory stays with its CLI owner.

This local design relies on trusted workstation and container administrators. A shared cloud service would require organization-owned identities, strong transport authentication, storage and process isolation between tenants, device enrollment and explicit export permissions. Keep those controls consistent with ADR 0005. A static hosted front end would not have safe access to local repositories, and adding a separate frontend framework would add another runtime to ship.

## Deployment and operations

The local image builds TypeScript in one stage and runs as the image's unprivileged Node user in the runtime stage. The Compose default publishes port 4170 on 127.0.0.1 with read-only workspace, state and root filesystem. It drops Linux capabilities, blocks privilege escalation and bounds CPU, memory and process count. Keep Docker files and configuration outside project data unless the operator deliberately includes them. The runtime is intended for local read-only analysis and the dashboard. Continue using the host CLI for Ollama and Git workflows. TypeScript is a runtime dependency because the static QA command parses TypeScript and JavaScript.

For rollback, stop the service and restore the earlier tested image and configuration before restarting. Keep the configuration and report state separately. The health endpoint confirms that the server responds. Use an authorized data-view check to verify mounted data and permissions. File identities in native Windows workflow state are tied to the native host view. Create workflow reports in the same filesystem runtime used to read them. Verification of a live account should exercise revoked credentials and project separation before considering sharing.

## Optional AWS evaluation

Keep the first deployment local. There is no AWS resource to provision, operate or pay for. If a future pilot needs managed compute, one Linux/x86 ECS Fargate task in US East (N. Virginia) with 0.25 vCPU and 0.5 GB for 730 hours costs roughly USD 9.01 per month for compute alone. This uses the AWS published example rates of USD 0.04048 per vCPU-hour and USD 0.004445 per GB-hour. The example excludes image storage, CloudWatch logs, public IPv4, networking, load balancer or private endpoints, backups, data transfer and tax. Reprice all components for the chosen region and deployment architecture before approving spend. No free credits are assumed. [AWS Fargate pricing](https://aws.amazon.com/fargate/pricing/) · [AWS worked pricing example](https://docs.aws.amazon.com/solutions/latest/prebid-server-deployment-on-aws/cost1.html) · [Amazon VPC pricing](https://aws.amazon.com/vpc/pricing/)

Keep private project files, prompts and sharing keys on owner-approved devices. A cloud pilot needs separate approval for its data scope, infrastructure and budget. Require scoped task and task-execution roles, private ingress or authenticated TLS, image rebuilds, explicit log retention without report payloads, credential rotation and revocation, backup and restore tests, cost alerts and a named owner for incident response. Measure CPU, memory and request latency on disposable data before setting production limits. [ECS task IAM](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security-iam-roles.html) · [ECS network security](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/security-network.html)

## Verification

The repository quality gate passed with 266 tests and two Windows native file-symlink skips. The successful run limited Vitest to two workers after concurrent Docker activity caused timeouts in existing subprocess tests. The test assertions and timeouts stayed intact.

A local Edge smoke test covered rejected credentials, keyboard sign-in, repository evidence, workflow tasks, expandable lifecycle citations, a 390-pixel viewport without page overflow and disconnect. HTTP tests covered invalid configuration, unauthorized projects, wrong roles, unexpected hosts and origins, mutation rejection, private path redaction and missing reports.

Docker Compose built the pinned Node image and reached a healthy state with read-only mounts, a read-only root filesystem, a non-root user and loopback port publication. Authenticated analysis and recommendation requests passed. The production image also ran the existing TypeScript static review command. The temporary service was then stopped and removed. AWS evaluation used published pricing and guidance without provisioning resources.
