import "dotenv/config";
import { program } from "commander";
import { ethers } from "ethers";
import { createInstance, SepoliaConfig } from "@zama-fhe/relayer-sdk/node";

const ERC7984_ABI = [
  "function confidentialBalanceOf(address account) view returns (bytes32)",
  "function confidentialTransfer(address to, bytes32 encryptedAmount, bytes inputProof) external",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function decimals() view returns (uint8)",
];

function getEnv() {
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    console.error("Error: PRIVATE_KEY is not set in .env");
    process.exit(1);
  }
  const rpcUrl =
    process.env.SEPOLIA_RPC_URL || "https://eth-sepolia.public.blastapi.io";
  return { privateKey, rpcUrl };
}

function setupProvider(rpcUrl: string, privateKey: string) {
  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const wallet = new ethers.Wallet(privateKey, provider);
  return { provider, wallet };
}

async function getFhevmInstance(rpcUrl: string) {
  console.log("Initializing fhEVM instance...");
  return createInstance({ ...SepoliaConfig, network: rpcUrl });
}

// --- balance command ---

program
  .command("balance")
  .description("Fetch and decrypt a confidential ERC-7984 token balance")
  .requiredOption("--token <address>", "ERC-7984 token contract address")
  .option(
    "--account <address>",
    "Address to check balance for (defaults to wallet address)",
  )
  .action(async (opts: { token: string; account?: string }) => {
    const { privateKey, rpcUrl } = getEnv();
    const { provider, wallet } = setupProvider(rpcUrl, privateKey);
    const account = opts.account || wallet.address;

    console.log(`Wallet:  ${wallet.address}`);
    console.log(`Account: ${account}`);
    console.log(`Token:   ${opts.token}\n`);

    const token = new ethers.Contract(opts.token, ERC7984_ABI, provider);

    const [name, symbol, decimals] = await Promise.all([
      token.name() as Promise<string>,
      token.symbol() as Promise<string>,
      token.decimals() as Promise<bigint>,
    ]);

    console.log(`Token:    ${name} (${symbol})`);
    console.log(`Decimals: ${decimals}`);

    const handle: string = await token.confidentialBalanceOf(account);
    console.log(`Handle:   ${handle}`);

    if (handle === ethers.ZeroHash) {
      console.log("\nBalance: 0 (no encrypted balance found)");
      return;
    }

    const instance = await getFhevmInstance(rpcUrl);
    const { publicKey, privateKey: decryptionKey } =
      instance.generateKeypair();

    const startTimestamp = Math.floor(Date.now() / 1000);
    const durationDays = 1;
    const contractAddresses = [opts.token];

    const eip712 = instance.createEIP712(
      publicKey,
      contractAddresses,
      startTimestamp,
      durationDays,
    );

    console.log("Signing decryption request...");
    const signature = await wallet.signTypedData(
      eip712.domain,
      {
        UserDecryptRequestVerification: [
          ...eip712.types.UserDecryptRequestVerification,
        ],
      },
      eip712.message,
    );

    console.log("Decrypting balance...");
    const decrypted = await instance.userDecrypt(
      [{ handle, contractAddress: opts.token }],
      decryptionKey,
      publicKey,
      signature,
      contractAddresses,
      account,
      startTimestamp,
      durationDays,
    );

    const handleKey = Object.keys(decrypted)[0] as `0x${string}` | undefined;
    if (handleKey === undefined) {
      console.error("\nError: Decryption returned no results.");
      process.exit(1);
    }

    const rawBalance = decrypted[handleKey];
    const formatted = ethers.formatUnits(rawBalance as bigint, decimals);

    console.log(`\nDecrypted balance: ${formatted} ${symbol}`);
    console.log(`Raw value:         ${rawBalance}`);
  });

// --- transfer command ---

program
  .command("transfer")
  .description("Send a confidential token transfer")
  .requiredOption("--token <address>", "ERC-7984 token contract address")
  .requiredOption("--to <address>", "Recipient address")
  .requiredOption("--amount <value>", "Amount to send (in human-readable units, e.g. 1.5)")
  .action(
    async (opts: { token: string; to: string; amount: string }) => {
      const { privateKey, rpcUrl } = getEnv();
      const { provider, wallet } = setupProvider(rpcUrl, privateKey);

      console.log(`Wallet: ${wallet.address}`);
      console.log(`Token:  ${opts.token}`);
      console.log(`To:     ${opts.to}`);
      console.log(`Amount: ${opts.amount}\n`);

      const token = new ethers.Contract(opts.token, ERC7984_ABI, wallet);

      const [name, symbol, decimals] = await Promise.all([
        token.name() as Promise<string>,
        token.symbol() as Promise<string>,
        token.decimals() as Promise<bigint>,
      ]);

      console.log(`Token:    ${name} (${symbol})`);
      console.log(`Decimals: ${decimals}`);

      // Convert human-readable amount to raw uint64
      const rawAmount = ethers.parseUnits(opts.amount, decimals);

      const instance = await getFhevmInstance(rpcUrl);

      // Create encrypted input
      console.log("Encrypting amount...");
      const input = instance.createEncryptedInput(opts.token, wallet.address);
      input.add64(rawAmount);
      const { handles, inputProof } = await input.encrypt();

      // Send the transaction
      console.log("Sending confidential transfer...");
      const tx = await token.confidentialTransfer(
        opts.to,
        handles[0],
        inputProof,
      );

      console.log(`Tx: https://sepolia.etherscan.io/tx/${tx.hash}`);
      console.log("Waiting for confirmation...");
      const receipt = await tx.wait();

      console.log(`\nConfirmed in block ${receipt.blockNumber}`);
      console.log(`Sent ${opts.amount} ${symbol} to ${opts.to}`);
    },
  );

// --- parse & run ---

program
  .name("confidential-token-cli")
  .description(
    "Fetch and decrypt confidential ERC-7984 token balances on Sepolia",
  );

program.parse();
