import {solve} from './solver.js';

self.onmessage = ({data:{input,seed}}) => {
  try {
    self.postMessage(solve(input,{seed}));
  } catch (error) {
    self.postMessage({status:'error',message:error.message});
  }
};
