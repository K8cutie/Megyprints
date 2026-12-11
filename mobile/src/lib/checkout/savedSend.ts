import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from '../supabase';
import { appPlatform, pageFonts } from '../../builder/BuilderProvider';
import { type PhoneOrder, runPhoneOrder } from './phoneSend';
import { sentFiles } from './sentFiles';
import { markOrderSending, startKeeper, startSending } from './backgroundSend';
import { sendFrame, type PlaceFrame } from './placeRun';
import type { PlacedOrder, SendStep } from './sendOrder';

type Input = Pick<PhoneOrder,'album'|'plan'|'cover'|'material'|'placed'>;
type Result = Awaited<ReturnType<typeof runPhoneOrder>>;
const prefix='megy-order-job-v1/';
type Observer=Pick<PhoneOrder,'onStep'|'onOrder'>;
type Running={ observers:Set<Observer>; promise:Promise<Result>; last?:SendStep; placed?:PlacedOrder };
const active=new Map<string,Running>();
function jobKey(input:Input){return prefix+input.plan.orderRow.user_id+'/'+(input.placed?.id??input.plan.orderRow.id);}
function attach(r:Running,o:Observer){
  r.observers.add(o);if(r.placed)o.onOrder(r.placed);if(r.last)o.onStep(r.last);
  return r.promise.finally(()=>r.observers.delete(o));
}
export function startSavedOrder(o:PhoneOrder):Promise<Result>{
  const key=jobKey(o);
  const running=active.get(key);if(running)return attach(running,o);
  const input:Input={plan:o.plan,album:o.album,cover:o.cover,material:o.material,placed:o.placed};
  const work:Running={observers:new Set([o]),promise:undefined as unknown as Promise<Result>};
  active.set(key,work);
  work.promise=(async()=>{
    const prior=await AsyncStorage.getItem(key);
    const frozen:Input=prior?JSON.parse(prior):input;
    if(!prior)await AsyncStorage.setItem(key,JSON.stringify(input));
    if(prior && !frozen.placed){
      const {data,error}=await supabase.from('orders').select('id,order_number,status,quoted_amount,amount')
        .eq('id',frozen.plan.orderRow.id).eq('user_id',frozen.plan.orderRow.user_id).maybeSingle();
      if(error)throw new Error('Reconnect to continue the saved order.');
      if(data)frozen.placed=data as PlacedOrder;
    }
    if(frozen.placed){work.placed=frozen.placed;for(const sub of work.observers)sub.onOrder(frozen.placed);}
    const result=await runPhoneOrder({...frozen,text:o.text,sent:o.sent,
      onStep(s){work.last=s;for(const sub of work.observers)sub.onStep(s);},
      async onOrder(row){
        frozen.placed=row;work.placed=row;await AsyncStorage.setItem(key,JSON.stringify(frozen));
        for(const sub of work.observers)sub.onOrder(row);
      },
    });
    await AsyncStorage.removeItem(key);return result;
  })().finally(()=>active.delete(key));
  return work.promise;
}
let restoring:Promise<void>|undefined;
export function recoverSavedOrders():Promise<void>{
  if(restoring)return restoring;
  restoring=(async()=>{
    const {data}=await supabase.auth.getSession();if(!data.session)return;
    const keys=(await AsyncStorage.getAllKeys()).filter(k=>k.startsWith(prefix+data.session!.user.id+'/'));
    for(const key of keys){
      const running=active.get(key);if(running){await running.promise.catch(()=>{});continue;}
      const raw=await AsyncStorage.getItem(key);if(!raw)continue;
      const input:Input=JSON.parse(raw);const text=await pageFonts();if(!text)continue;
      const stop=startSending();const keeper=await startKeeper('Resuming your saved order…');
      let prev:PlaceFrame['progress']|null=null;
      try{
        const r=await startSavedOrder({...input,text,sent:sentFiles(appPlatform().deviceStore),onOrder:row=>markOrderSending(row.id),
          onStep(s){const frame=sendFrame(prev,s);prev=frame.progress;keeper.step(frame);}});
        await keeper.sent(r.order,r.paidByTester,null,true);
      }catch(e){await keeper.failed(e instanceof Error?e.message:'Open Your orders to continue.',true);}
      finally{stop();}
    }
  })().finally(()=>{restoring=undefined;});
  return restoring;
}
