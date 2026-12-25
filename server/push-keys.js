// Makes the pair of keys for notifications. Run it once, and put both lines into the live server's settings.
import crypto from 'node:crypto';
const pair = crypto.createECDH('prime256v1');
pair.generateKeys();
console.log(`PUSH_PUBLIC_KEY=${pair.getPublicKey('base64url')}\nPUSH_PRIVATE_KEY=${pair.getPrivateKey('base64url')}`);
