# handle-ownership-rendering-lambda

Ada Handles's Ownership and Rendering Check Lambda

Chain reads use Koios on the configured `NETWORK` (`mainnet`, `preprod`, or `preview`). Set `KOIOS_API_BEARER_TOKEN` for authenticated Koios access; it may be empty for the anonymous tier. Asset datums are read only from a unique current UTxO; missing or ambiguous results are errors. The monitor is read-only and never submits transactions.
