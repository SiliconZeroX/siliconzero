import { useEffect, useRef, useState } from "react";
import { isAddressEqual, numberToHex, type Hex } from "viem";
import { xLayerClient as client } from "@/config/chains";
import { TEST1_DIRECTORY_HASH } from "@/data/test1Catalog";
import { chipInteractions, type ChipAction } from "@/lib/chipInteractions";
import { pilotGate, seasonRelease } from "@/lib/pilotGate";
import { readPilotLedger, type PilotLedger } from "@/lib/pilotLedger";
import { walletAccount, walletChainId, hasErrorCode } from "@/lib/prelaunchWallet";
import type { usePrelaunchWallet } from "./usePrelaunchWallet";

export type SeasonWallet = ReturnType<typeof usePrelaunchWallet>;
const api = seasonRelease ? chipInteractions(client, seasonRelease) : null;
type Inventory = Awaited<ReturnType<NonNullable<typeof api>["inventory"]>>;
type Snapshot = { gate: Awaited<ReturnType<typeof pilotGate>>; ledger?: PilotLedger; inventory?: Inventory };
type Phase = "reading" | "review" | "sign" | "mining" | "confirmed" | "reverted" | "unknown" | "rejected" | "invalid";
type Tx = { phase: Phase; hash?: Hex };
type Review = { session: SeasonWallet["connection"]; action: ChipAction; text:string };

export function usePioneer(wallet:SeasonWallet) {
  const [data,setData] = useState<Snapshot>();
  const [failed,setFailed] = useState(false);
  const [busy,setBusy] = useState(false);
  const [revision,change] = useState(0);
  const [cursor,move] = useState<{page:number; blockNumber?:bigint}>({page:0});
  const [review,setReview] = useState<Review>();
  const [tx,setTx] = useState<Tx>();
  const sending = useRef(false);
  const account = wallet.connection?.account;
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => {mounted.current = false;}; }, []);
  function refresh() { move({page:0}); change(x=>x+1); }
  useEffect(() => {
    if (!seasonRelease || !api) return;
    const d=seasonRelease, service=api;
    let disposed=false, running=false;
    async function sync() {
      if (running) return;
      running=true;
      setBusy(true);
      try {
        const gate=await pilotGate(client,d,TEST1_DIRECTORY_HASH);
        const [ledger,inventory] = await Promise.all([
          gate.live ? readPilotLedger(client,d,{account,blockNumber:cursor.blockNumber??gate.blockNumber,page:cursor.page}) : undefined,
          gate.live && account ? service.inventory(account,cursor.blockNumber??gate.blockNumber) : undefined,
        ]);
        if(inventory && !isAddressEqual(inventory.materials,d.materials)) throw Error("materials");
        if(!disposed){setData({gate,ledger,inventory});setFailed(false);}
      } catch {
        if(!disposed){setData(undefined);setFailed(true);}
      } finally {
        running=false;
        if(!disposed)setBusy(false);
      }
    }
    void sync();
    const timer=setInterval(()=>{if(!document.hidden)void sync();},30000);
    return ()=>{disposed=true;clearInterval(timer);};
  },[account,revision,cursor]);
  const locked = !!tx && ["reading","sign","mining","unknown"].includes(tx.phase);
  const live = data?.gate.live===true && !!data.ledger && !failed;
  const canSign=!!(account && live && wallet.connection?.chainId===196 && !wallet.busy && !locked && !review);
  function request(action: ChipAction, text:string) {
    if(canSign) {setTx(undefined);setReview({session:wallet.connection,action,text});}
  }

  async function receipt(hash:Hex) {
    setTx({phase:"mining",hash});
    try {
      const result = await client.waitForTransactionReceipt({hash,timeout:120000,confirmations:2});
      if (result.transactionHash.toLowerCase()!==hash.toLowerCase()) throw Error("replacement");
      setTx({phase:result.status==="success"?"confirmed":"reverted",hash});
      refresh();
    } catch { setTx({phase:"unknown",hash}); }
  }

  async function confirm() {
    const session=wallet.connection;
    if(!live || !review || !session || session!==review.session || !seasonRelease || !api || sending.current || locked) return;
    sending.current=true;
    setReview(undefined);
    setTx({phase:"reading"});
    try {
      const {provider,account}=session;
      const verify=async()=>{
        const [chain,accounts] = await Promise.all([provider.request({method:"eth_chainId"}),provider.request({method:"eth_accounts"})]);
        const actor=walletAccount(accounts);
        if(!mounted.current || wallet.current.current!==session || walletChainId(chain)!==196 ||
          !actor || !isAddressEqual(actor,account)) throw Error("Session changed");
      };
      await verify();
      const fresh=await pilotGate(client,seasonRelease,TEST1_DIRECTORY_HASH);
      if(!fresh.live) throw Error("Pre-launch");
      const unsigned=await api.prepare(account,review.action);
      if(unsigned.chainId!==196 || !isAddressEqual(account,unsigned.account) || unsigned.blockNumber<fresh.blockNumber)
        throw Error("Stale quote");
      await verify();
      setTx({phase:"sign"});
      const hash=await provider.request({method:"eth_sendTransaction",params:[{from:account,to:unsigned.to,
        data:unsigned.data,value:numberToHex(unsigned.value),chainId:"0xc4"}]});
      if(!/^0x[0-9a-f]{64}$/i.test(hash)) throw Error("Wallet response");
      await receipt(hash);
    } catch (e) {
      setTx({phase:hasErrorCode(e,4001)?"rejected":"invalid"});
    } finally {sending.current=false;}
  }
  return {account,api,data,live,busy,failed,canSign,revision,refresh,request,review,confirm,
    cancel:()=>setReview(undefined),tx,check:()=>tx?.hash && receipt(tx.hash),
    page:(n:number)=>{if(data?.ledger && !busy && n>=0) move({page:n,blockNumber:data.ledger.blockNumber});}};
}
export type Pioneer = ReturnType<typeof usePioneer>;
