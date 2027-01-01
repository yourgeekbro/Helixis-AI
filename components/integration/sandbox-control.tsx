"use client";
import {useState} from "react";
import {useRouter} from "next/navigation";
import type {Command} from "../../lib/server/integration/sandbox-console";

export function SandboxControl({url,command}:{url:string;command:Command}) {
  const router=useRouter();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const label=command.action==="SUSPEND"?"Suspend":"Resume";
  async function update(){
    if(busy || !window.confirm(label+" sandbox registration "+command.registrationId+"?")) return;
    setBusy(true);
    try {
      const response=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(command),redirect:"error"});
      setMessage(response.ok?"Registration updated.":response.status===409?"Registration changed. Check the latest status.":
        response.status===403?"You no longer have access.":"Could not confirm the change. Refresh to check.");
      router.refresh();
    } catch {setMessage("Could not confirm the change. Retry or refresh to check.");}
    finally {setBusy(false);}
  }
  return <div><button className="portal-button portal-button-outline" type="button" disabled={busy} onClick={update}>
    {busy?"Updating…":label+" registration"}</button><p role="status">{message}</p></div>;
}
