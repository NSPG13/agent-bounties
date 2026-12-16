import {evaluate} from './vm-entry.mjs';
self.onmessage=async event=>{
  try {const passed=await evaluate(event.data);self.postMessage({state:passed?'pass':'fail'});}
  catch {self.postMessage({state:'unavailable'});}
  finally {self.close();}
};
