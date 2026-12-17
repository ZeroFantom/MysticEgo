import {test} from 'node:test';
import assert from 'node:assert/strict';
import {pageRails,walkStep} from '../packages/ui/src/avatar/webWalk.ts';

test('only visible ledges with room for a complete figure are selected',()=>{
  const view={left:10,right:390,top:50,bottom:750};
  const panel={left:-10,top:340,right:620};
  assert.deepEqual(pageRails(view,100,150,[panel,panel,{...panel,top:80},{...panel,top:780},{...panel,right:40}]),
    [{left:10,right:290,top:209.5}]);
  assert.deepEqual(pageRails(view,100,150,[]),[{left:10,right:290,top:600}]);
  assert.deepEqual(pageRails(view,401,150,[panel]),[]);
});

test('both edges cause a recoil, a seated rest and a reverse walk',()=>{
  const rail={left:10,right:210,top:125};
  for(const direction of [1,-1]){
    let state={x:direction===1?209:11,direction,phase:'walk',elapsed:0};
    const phases=new Set();
    for(let i=0;i<93;i++){
      state=walkStep(state,rail,.05);
      phases.add(state.phase);
      assert(state.x>=10&&state.x<=210);
      if(state.phase==='perch')assert.equal(state.x,direction===1?184:36);
    }
    assert.deepEqual([...phases],['bump','perch','walk']);
    assert.equal(state.direction,-direction);
  }
});

test('a background gap cannot teleport the figure and a tiny ledge parks it',()=>{
  const state={x:90,direction:1,phase:'walk',elapsed:0};
  const rail={left:30,right:900,top:12};
  assert(walkStep(state,rail,30).x<95);
  assert.equal(walkStep(state,rail,NaN).x,90);
  assert.equal(walkStep(state,{...rail,right:35},1).phase,'perch');
});
