import type { SnippetOptions } from "./types.js";

/**
 * Strict allowlist for CLI identifiers (contract names, method names, networks).
 * Rejects control characters (\x00-\x1f) and any shell metacharacters.
 */
const CLI_IDENTIFIER_RE = /^[A-Za-z0-9_.-]+$/;

function assertCliIdentifier(value: string, label: string): string {
  if (typeof value !== "string" || !CLI_IDENTIFIER_RE.test(value)) {
    throw new Error(
      `Invalid ${label}: must match ${CLI_IDENTIFIER_RE} (no control characters or shell metacharacters)`
    );
  }
  return value;
}

/**
 * POSIX single-quote shell escaping. Wraps the value in single quotes and
 * escapes embedded single quotes as '\'' so the shell treats the entire
 * value as a single literal argument.
 */
export function shellEscape(value: string): string {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function bigIntReplacer(_key: string, value: unknown): unknown {
  return typeof value === "bigint" ? value.toString() : value;
}

export function safeStringify(value: unknown): string {
  return JSON.stringify(value, bigIntReplacer);
}

export function generateTsSnippet(options: SnippetOptions): string {
  const { contract, method, args, network } = options;
  const argsJson = safeStringify(args ?? {});
  return [
    `import { ${contract}Client } from "@cypher-gridpay/contracts-sdk";`,
    "",
    `const client = new ${contract}Client({ network: "${network}" });`,
    "",
    `await client.${method}(${argsJson});`,
  ].join("\n");
}

function toPythonLiteral(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "bigint") return `"${value.toString()}"`;
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "None";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map(toPythonLiteral).join(", ")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${JSON.stringify(k)}: ${toPythonLiteral(v)}`
    );
    return `{${entries.join(", ")}}`;
  }
  return JSON.stringify(String(value));
}

export function generatePySnippet(options: SnippetOptions): string {
  const { contract, method, args, network } = options;
  const argsLiteral = toPythonLiteral(args ?? {});
  return [
    `from cypher_gridpay_sdk import ${contract}Client`,
    "",
    `client = ${contract}Client(network=${JSON.stringify(network)})`,
    "",
    `client.${method}(**${argsLiteral})`,
  ].join("\n");
}

export function generateCliSnippet(options: SnippetOptions): string {
  const { contract, method, args, network } = options;
  const safeMethod = assertCliIdentifier(method, "methodName");
  const safeNetwork = assertCliIdentifier(network, "network");
  // Contract is used only as a comment/identifier hint; validate it too.
  assertCliIdentifier(contract, "contractId");

  const parts: string[] = [
    "stellar contract invoke",
    "--id",
    shellEscape("<CONTRACT_ID>"),
    "--source",
    shellEscape("<KEY>"),
    "--network",
    shellEscape(safeNetwork),
    "--",
    safeMethod,
  ];

  for (const [key, value] of Object.entries(args ?? {})) {
    const safeKey = assertCliIdentifier(key, "argument name");
    parts.push(`--${safeKey}`);
    if (typeof value === "string") {
      parts.push(shellEscape(value));
    } else if (typeof value === "bigint") {
      parts.push(shellEscape(value.toString()));
    } else if (typeof value === "number" || typeof value === "boolean") {
      parts.push(shellEscape(String(value)));
    } else if (value === null || value === undefined) {
      parts.push(shellEscape(""));
    } else {
      parts.push(shellEscape(safeStringify(value)));
    }
  }

  return parts.join(" ");
}
