const test=require("node:test");
const assert=require("node:assert/strict");
const {Aes256GcmTransactionProtector}=require("../.test-dist/lib/server/auth/postgres-auth-repository.js");

test("AES-256-GCM protects raw OIDC nonce and PKCE verifier with state-bound additional data",()=>{
 const protector=new Aes256GcmTransactionProtector("a".repeat(64));
 const stateDigest="b".repeat(64),nonce="high-entropy-nonce",pkceVerifier="high-entropy-pkce-verifier";
 const sealed=protector.seal({nonce,pkceVerifier},stateDigest);
 assert.equal(sealed.includes(nonce),false);
 assert.equal(sealed.includes(pkceVerifier),false);
 assert.deepEqual(protector.open(sealed,stateDigest),{nonce,pkceVerifier});
});

test("AES-256-GCM rejects a different state binding and ciphertext tampering",()=>{
 const protector=new Aes256GcmTransactionProtector("b".repeat(64));
 const sealed=protector.seal({nonce:"n",pkceVerifier:"v"},"c".repeat(64));
 assert.throws(()=>protector.open(sealed,"d".repeat(64)),/DECRYPTION_FAILED/);
 const parts=sealed.split(".");
 parts[3]=(parts[3][0]==="A"?"B":"A")+parts[3].slice(1);
 assert.throws(()=>protector.open(parts.join("."),"c".repeat(64)),/DECRYPTION_FAILED/);
});

test("transaction protector rejects encryption keys that are not 256 bits",()=>{
 assert.throws(()=>new Aes256GcmTransactionProtector("short"),/256_BIT/);
});
