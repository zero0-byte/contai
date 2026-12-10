// Publica firestore.rules direto pela API de Security Rules do Firebase.
// Usa a chave de conta de serviço do Admin SDK (GOOGLE_APPLICATION_CREDENTIALS),
// que já tem permissão para regras sem precisar de papéis extras no Google Cloud.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(process.env.DEPS_DIR + "/");
const { initializeApp, applicationDefault } = require("firebase-admin/app");
const { getSecurityRules } = require("firebase-admin/security-rules");

const projectId = "contaiapp-96e46";
initializeApp({ credential: applicationDefault(), projectId });

const source = readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
const ruleset = await getSecurityRules().releaseFirestoreRulesetFromSource(source);
console.log(`Regras publicadas em ${projectId}: ${ruleset.name} (${ruleset.createTime})`);
