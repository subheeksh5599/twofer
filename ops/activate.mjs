// EIP-7702 activation: the account signs an authorization to TwoferExecutor, a relayer sends it.
// The account never needs PHRS. Run: npm run activate -- A   (or B, C)
import { privateKeyToAccount } from "viem/accounts"
import { deployment, loadEnv, pub, wallet, EXPLORER } from "./lib.mjs"

const who = (process.argv[2] ?? "A").toUpperCase()
const env = loadEnv()
const user = privateKeyToAccount(env[`PRIVATE_KEY_${who}`])
const d = deployment()
const { account: relayer, client } = wallet("DEPLOYER_PRIVATE_KEY")

const before = await pub.getCode({ address: user.address })
const nonce = await pub.getTransactionCount({ address: user.address })
const auth = await user.signAuthorization({ contractAddress: d.executor, chainId: 688689, nonce })
const hash = await client.sendTransaction({
  to: user.address,
  data: "0x",
  authorizationList: [auth],
  gas: 80_000n,
  maxFeePerGas: 2_000_000_000n,
  maxPriorityFeePerGas: 0n,
})
const r = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 })
const after = await pub.getCode({ address: user.address })
console.log(JSON.stringify({ account: user.address, relayer: relayer.address, tx: hash, status: r.status, block: Number(r.blockNumber), gasUsed: Number(r.gasUsed), codeBefore: before ?? "0x", codeAfter: after, explorer: `${EXPLORER}/tx/${hash}` }, null, 2))
if (after?.toLowerCase() !== ("0xef0100" + d.executor.slice(2)).toLowerCase()) throw new Error("designator does not point at TwoferExecutor")
