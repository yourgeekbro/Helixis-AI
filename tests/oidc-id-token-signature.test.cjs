const test = require("node:test");
const assert = require("node:assert/strict");
const { generateKeyPairSync, sign } = require("node:crypto");
const { requireSignedIdTokens } = require("../.test-dist/lib/server/auth/oidc-provider.js");

test("OIDC grants require a signature from the issuer's published key", async () => {
  const oidc = await import("openid-client");
  const issuer = "https://identity.synthetic.test";
  const config = new oidc.Configuration({
    issuer, token_endpoint: issuer + "/token", jwks_uri: issuer + "/keys",
    id_token_signing_alg_values_supported: ["RS256"]
  }, "synthetic", undefined, oidc.None());
  const pair = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
  const trusted = pair();
  const unrelated = pair();
  let signingKey = trusted.privateKey;
  let keyRequests = 0;
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  config[oidc.customFetch] = async url => {
    if (String(url) === issuer + "/keys") {
      keyRequests++;
      return Response.json({keys: [
        {...trusted.publicKey.export({format:"jwk"}), kid:"primary", use:"sig", alg:"RS256"}
      ]});
    }
    assert.equal(String(url), issuer + "/token");
    const now = Math.floor(Date.now()/1000);
    const payload = encode({alg:"RS256", kid:"primary"}) + "." + encode({
      iss: issuer, aud:"synthetic", sub:"clinician", iat:now, exp:now+300, nonce:"test-nonce"
    });
    const signature = sign("RSA-SHA256", Buffer.from(payload), signingKey);
    return Response.json({
      token_type:"Bearer", access_token:"synthetic", id_token:payload+"."+signature.toString("base64url")
    });
  };
  const client = requireSignedIdTokens(config);
  const grant = code => oidc.authorizationCodeGrant(client,
    new URL("https://app.synthetic.test/callback?code="+code+"&state=state"),
    {expectedNonce:"test-nonce", expectedState:"state"});
  assert.equal((await grant("first")).claims().sub, "clinician");
  assert.ok(keyRequests > 0);
  signingKey = unrelated.privateKey;
  await assert.rejects(grant("second"));
});
