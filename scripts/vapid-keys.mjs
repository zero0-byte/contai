// Gera o par de chaves VAPID das notificações. Rode uma vez: node scripts/vapid-keys.mjs
// e cole os dois valores nas variáveis do Netlify (a privada marcada como secreta).
import { generateVapidKeys } from "../netlify/lib/webpush.mjs";

const { publicKey, privateKey } = await generateVapidKeys();
console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);
