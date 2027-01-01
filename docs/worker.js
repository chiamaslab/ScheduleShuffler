import {solve} from './solver.js';

self.onmessage = ({data:{input,seed}}) => {
  try {
    self.postMessage(solve(input,{seed,timeoutMs:5000}));
  } catch (error) {
    self.postMessage({status:'error',message:error.message});
  }
};
