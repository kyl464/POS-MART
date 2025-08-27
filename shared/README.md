# Shared API Schema (OpenAPI)

- File: `openapi.yaml`
- Versi: pakai semver. Update **minor** untuk tambah field backward-compatible, **major** untuk breaking.

## Generate Client
### Next.js (TypeScript types)
```bash
npm i -D openapi-typescript
npx openapi-typescript shared/openapi.yaml -o admin-web/src/lib/api-types.ts

# Contoh pakai openapi-generator-cli
npx @openapitools/openapi-generator-cli generate \
  -i shared/openapi.yaml \
  -g kotlin \
  -o POSAPP/generated




