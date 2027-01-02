"use strict";
// Canonical P105 web target fingerprint. No database credentials, network
// calls, or independently invented target information enter this helper.
const {createHash}=require("node:crypto");
const {isIP}=require("node:net");
const hash=x=>createHash("sha256").update(x).digest("hex");
const WEB="helixis_beta_web";
const fail=()=>{throw Error("Explicit valid staging web target and approved TLS route required.");};
function webRoute(host,port,ca){
  if(typeof host!=="string"||host.length>253||!host||
    (!isIP(host)&&!host.split(".").every(label=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))))fail();
  // Normalize exactly as the URL used by connectionConfig; no URL, query
  // string, credentials, wildcards, trailing dot, or alternate port notation.
  const normalized=new URL("https://"+(isIP(host)===6?"["+host+"]":host)).hostname.replace(/^\[|\]$/g,"").toLowerCase();
  if(typeof port==="string"&&!/^[1-9][0-9]{0,4}$/.test(port))fail();
  if(typeof port!=="number"&&typeof port!=="string")fail();
  const number=Number(port);
  if(!Number.isInteger(number)||number<1||number>65535||typeof ca!=="string"||
    ca.length>65536||!ca.includes("-----BEGIN CERTIFICATE-----"))fail();
  return {host:normalized,port:number,caSha256:hash(ca)};
}
function webTargetFingerprint(target,host,port,ca){
  const {databaseName,serverAddress,serverPort,databaseOid}=target||{};
  // inet_server_addr()::text can include CIDR suffix; preserve the exact
  // observed text. This deliberately does not infer identity from DNS.
  if(typeof databaseName!=="string"||!/^helixis_synthetic_beta_[a-z0-9_]{1,24}$/.test(databaseName)||
    typeof serverAddress!=="string"||!isIP(serverAddress.split("/")[0])||
    !/^[0-9a-f.:]+(?:\/[0-9]{1,3})?$/i.test(serverAddress)||
    typeof serverPort!=="string"||! /^[1-9][0-9]{0,4}$/.test(serverPort)||Number(serverPort)>65535||
    typeof databaseOid!=="string"||! /^[1-9][0-9]{0,9}$/.test(databaseOid)||Number(databaseOid)>4294967295)fail();
  const route=webRoute(host,port,ca);
  const observed=databaseName+"@"+serverAddress+":"+serverPort+"#role="+WEB+"#db="+databaseOid;
  return {observed,targetSha256:hash(JSON.stringify([observed,route.host,route.port,route.caSha256]))};
}
module.exports={webRoute,webTargetFingerprint};
