import type {Capability} from '@mysticego/sdk';
import {operationKey,requiresApproval} from '../app/commandWorkspace.ts';
import type {CommandArguments} from './arguments.ts';

type Selection = {
  targetId:string;
  session:string;
  command:Capability|undefined;
  args:CommandArguments|null;
  approval:string;
  busy:boolean;
  online:boolean;
  supported:boolean;
  loading:boolean;
  error:string;
};

/** A non-null request is both the submit guard and the exact payload checked for approval. */
export function prepareDispatch(selection:Selection){
  const {targetId,session,command,args,approval,busy,online,supported,loading,error}=selection;
  const needsConfirm=!!command && requiresApproval(command);
  const approvalKey=command && args ? operationKey(targetId,command.id,[session,args]) : '';
  const confirmed=needsConfirm && !!approvalKey && approval===approvalKey;
  const ready=!!targetId && online && supported && !loading && !error && !busy;
  const request=ready && command && args && (!needsConfirm || confirmed)
    ? {targetId,commandId:command.id,...args,confirmedByHuman:confirmed,timeoutSeconds:45}
    : null;
  return {needsConfirm,approvalKey,confirmed,request};
}
