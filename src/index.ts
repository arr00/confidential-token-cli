import "dotenv/config";
import { program } from "commander";
import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";

const ERC7984_ABI = [
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

program
  .name("confidential-token-cli")
  .description(
    "Fetch and decrypt confidential ERC-7984 token balances on Sepolia",
  )
  .requiredOption("--token <address>", "ERC-7984 token contract address")
  .option(
    "--account <address>",
    "Address to check balance for (defaults to wallet address)",
  )
  .parse();

const opts = program.opts<{
  token: string;
  account?: string;
}>();

async function main() {
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    console.error("Error: PRIVATE_KEY is not set in .env");
    process.exit(1);
  }

  const rpcUrl =
    process.env.SEPOLIA_RPC_URL || "https://eth-sepolia.public.blastapi.io";
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = new ethers.Wallet(privateKey, provider);
  const account = opts.account || wallet.address;

  console.log(`Wallet:  ${wallet.address}`);
  console.log(`Account: ${account}`);
  console.log(`Token:   ${opts.token}`);
  console.log();

  // Fetch token metadata
  const token = new ethers.Contract(opts.token, ERC7984_ABI, provider);

  const [name, symbol, decimals] = await Promise.all([
    token.name() as Promise<string>,
    token.symbol() as Promise<string>,
    token.decimals() as Promise<bigint>,
  ]);

  console.log(`Token:    ${name} (${symbol})`);
  console.log(`Decimals: ${decimals}`);

  // Get encrypted balance handle
  const handle: string = await token.confidentialBalanceOf(account);
  console.log(`Handle:   ${handle}`);

  if (handle === ethers.ZeroHash) {
    console.log("\nBalance: 0 (no encrypted balance found)");
    return;
  }

  // Initialize fhEVM instance
  console.log("\nInitializing fhEVM instance...");
  const instance = await createInstance({
    ...SepoliaConfig,
    network: rpcUrl,
  });
  // Generate keypair for decryption
  const { publicKey, privateKey: decryptionKey } = instance.generateKeypair();

  // Create EIP-712 typed data for decryption authorization
  const startTimestamp = Math.floor(Date.now() / 1000);
  const durationDays = 1;
  const contractAddresses = [opts.token];

  const eip712 = instance.createEIP712(
    publicKey,
    contractAddresses,
    startTimestamp,
    durationDays,
  );

  // Sign the EIP-712 message
  console.log("Signing decryption request...");
  const signature = await wallet.signTypedData(
    eip712.domain,
    {
      UserDecryptRequestVerification:
        [...eip712.types.UserDecryptRequestVerification],
    },
    eip712.message,
  );

  // Decrypt the balance
  console.log("Decrypting balance...");
  const handles = [{ handle, contractAddress: opts.token }];

  const decrypted = await instance.userDecrypt(
    handles,
    decryptionKey,
    publicKey,
    signature,
    contractAddresses,
    account,
    startTimestamp,
    durationDays,
  );

  // Display result
  const handleKey = Object.keys(decrypted)[0];
  if (handleKey === undefined) {
    console.error("\nError: Decryption returned no results.");
    process.exit(1);
  }

  const rawBalance = decrypted[handleKey];
  const formatted = ethers.formatUnits(rawBalance as bigint, decimals);

  console.log(`\nDecrypted balance: ${formatted} ${symbol}`);
  console.log(`Raw value:         ${rawBalance}`);
}

main().catch((err) => {
  console.error("\nError:", err.message || err);
  process.exit(1);
});
