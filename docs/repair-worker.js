import {suggestChanges} from './repair.js'
import {validate} from './model.js'
import {solve} from './solver.js'

self.onmessage = ({data:{plan,checkOnly}}) => {
  try {
    // Preview only feasibility. Maximize is preserved for subsequent shuffles.
    const result = checkOnly ? solve({...plan,cards:validate(plan),maximize:false}) : suggestChanges(plan)
    self.postMessage(result)
  } catch (error) {
    self.postMessage({status:'error',message:error.message})
  }
}
