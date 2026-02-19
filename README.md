# Confidential Token CLI

CLI tool for interacting with [ERC-7984](https://ethereum-magicians.org/t/erc-7984-confidential-token-standard) confidential tokens on Sepolia. Fetch encrypted balances, decrypt them, and send confidential transfers using Zama's fhEVM.

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` with your values:

```
SEPOLIA_RPC_URL=<Your RPC URL>
PRIVATE_KEY=<0xYourPrivateKeyHere>
```

## Commands

### Check balance

Fetch and decrypt the confidential balance of a token.

```bash
npm start -- balance --token <tokenAddress>
```

Check another account's balance:

```bash
npm start -- balance --token <tokenAddress> --account <address>
```

> **NOTE:** You must have explicit ACL permission to decrypt another user's balance.

### Transfer tokens

Send a confidential token transfer. The amount is encrypted client-side before being submitted on-chain.

```bash
npm start -- transfer --token <tokenAddress> --to <recipient> --amount <value>
```

The `--amount` is in human-readable units (e.g. `1.5`), automatically scaled by the token's decimals.

## Example

```bash
# Check your balance
npm start -- balance --token 0x2134820df0cb0fc47Bb1bd235200C8d0D68239a7

# Send 10 tokens
npm start -- transfer \
  --token 0x2134820df0cb0fc47Bb1bd235200C8d0D68239a7 \
  --to 0xRecipientAddress \
  --amount 10
```

## How it works

1. **Balance**: Calls `confidentialBalanceOf()` to get an encrypted handle, then uses the Zama relayer SDK to generate a keypair, sign an EIP-712 decryption request, and decrypt the value via the KMS.
2. **Transfer**: Encrypts the amount using `createEncryptedInput().add64()`, then calls `confidentialTransfer(to, handle, inputProof)` on-chain.
