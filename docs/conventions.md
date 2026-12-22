# Conventions

How code is written in this repository, so the next change looks like the last one.

## Structure

- **One NestJS module per capability**, in its own folder under `src/`: the controller, the providers, and the module file side by side. A module exports only what other modules need.
- **Domain logic is plain TypeScript** in a `domain/` folder: no NestJS, no Drizzle, no HTTP. It is the part that is unit-tested most.
- **Services depend on ports, not on libraries.** A port is an abstract class, used directly as the injection token (`PaymentEventStore`). The implementation is bound in the module (`{ provide: PaymentEventStore, useClass: DrizzlePaymentEventStore }`).
- **Controllers stay thin**: read the request, call one service method, shape the response. Status codes and HTTP exceptions belong here and nowhere deeper.
- **Wire formats stay at the edge.** The provider's snake_case JSON is mapped to the domain's camelCase types in the controller; the domain never sees `payment_id`.

## Code

- **ESM**, as NestJS 12 requires: relative imports end in `.js`.
- **Validation with Zod schemas** passed to `@Body({ schema })`; the handler's type is `z.infer<typeof schema>`. One schema validates, types and documents.
- **Configuration through `ConfigService`**, validated at startup by `src/config/env.ts`. The process refuses to start with a missing or malformed variable.
- **Money is an integer** in minor units (halalas). Never floating point.
- **Names say what things are**: `PaymentEventStore`, `derivePaymentState`, `WebhookSignatureGuard`. Files are kebab-case with a role suffix (`.controller.ts`, `.service.ts`, `.guard.ts`, `.schema.ts`, `.store.ts`).
- **Comments explain why, not what**: a constraint, a trade-off, a non-obvious consequence. Code that needs a comment to say what it does is rewritten instead.
- **Errors are not swallowed.** Anything unexpected reaches Nest's exception layer and becomes a `500`, which makes the provider retry.

## Tests

- Unit tests sit next to the code as `*.spec.ts`; e2e tests are in `test/` as `*.e2e-spec.ts`.
- A test name states the behaviour: `counts a redelivered refund once`, not `test refund 2`.
- Anything whose correctness depends on PostgreSQL is tested against PostgreSQL (Testcontainers), not a mock.
- A bug fix starts with a failing test.

## Formatting and lint

`npm run lint` (oxlint, type-aware) and `npm run format:check` (Prettier) run in CI and must pass. `npm run format` fixes formatting.

## Commits and pull requests

- [Conventional Commits](https://www.conventionalcommits.org): `feat:`, `fix:`, `test:`, `docs:`, `ci:`, `build:`, `chore:`, `refactor:`. The subject says what changes, in the imperative; the body says why.
- One logical change per commit. A commit builds and passes its tests.
- Work happens on a branch and reaches `main` through a pull request whose description says what changed, why, and how it was checked.
- Merge with a merge commit, so `main` keeps the full history.

## Database changes

1. Change `src/database/schema.ts`.
2. `npm run db:generate` writes a new SQL migration in `drizzle/`. Read it before committing it.
3. Migrations are applied when the service starts. They must be backward compatible with the revision still running (add first, remove in a later release).
