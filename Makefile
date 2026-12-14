# Twofer: one entry point for tests, verification and reproduction.
# Keys are read from .env (see .env.example) and never printed.

.PHONY: install test test-contracts test-sdk snapshot verify-dry verify reproduce

install:
	cd ops && npm ci
	cd sdk && npm ci

test: test-contracts test-sdk

test-contracts:
	cd contracts && forge test

test-sdk:
	cd sdk && npm test

# Read-only: snapshot of A, B, C and the vault, plus the sponsor's check() for every planned case.
verify-dry:
	cd contracts && forge build
	cd ops && npm run verify -- --dry

# Sends every boundary case as a 0x53 paid by TwoferSponsor and writes docs/FEE_ATTRIBUTION.md.
# Stops with exit code 2 if the registry vault cannot pay yet.
verify:
	cd contracts && forge build
	cd ops && npm run verify

# Keyless: re-reads every published transaction hash on Atlantic.
reproduce:
	cd ops && npm run reproduce
