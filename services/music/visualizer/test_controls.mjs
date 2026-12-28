import {test} from 'node:test';
import assert from 'node:assert/strict';
import {navigateGroup,panelPosition} from './web/controls.js';

function controls(){
  const calls=[];
  const buttons=['one','disabled','hidden','last'].map(label=>({
    hidden:label==='hidden',disabled:label==='disabled',
    focus(){calls.push(label+':focus');},
    click(){calls.push(label+':click');}
  }));
  function move(key,index,options={}){
    const e={key,target:buttons[index],preventDefault(){this.defaultPrevented=true;},...options.event};
    navigateGroup(e,buttons,options.activate,options.vertical);
    return !!e.defaultPrevented;
  }
  return {move,calls};
}

test('arrows switch presets while skipping disabled or hidden controls',()=>{
  const {move,calls}=controls();
  assert.equal(move('ArrowLeft',0,{activate:true}),true);
  assert.equal(move('ArrowRight',3,{activate:true}),true);
  assert.deepEqual(calls,['last:focus','last:click','one:focus','one:click']);
});

test('moving among shot edits or menu actions never executes them',()=>{
  const {move,calls}=controls();
  assert.equal(move('End',0),true);
  assert.equal(move('Home',3),true);
  assert.equal(move('ArrowDown',0,{vertical:true}),true);
  assert.equal(move('ArrowUp',3,{vertical:true}),true);
  assert.deepEqual(calls,['last:focus','one:focus','last:focus','one:focus']);
});

test('navigation leaves native activation, IME input and modifier keys alone',()=>{
  const {move,calls}=controls();
  for(const key of [' ','Enter','Escape','ArrowDown'])assert.equal(move(key,0,{activate:true}),false);
  for(const flag of ['ctrlKey','altKey','metaKey','shiftKey','isComposing']){
    assert.equal(move('ArrowRight',0,{activate:true,event:{[flag]:true}}),false);
  }
  assert.deepEqual(calls,[]);
});

test('lyric menu flips upward and stays within a narrow phone',()=>{
  const view={width:320,height:530},panel={width:168,height:138};
  const result=panelPosition({top:460,bottom:500,right:318},panel,view);
  assert.equal(result.top+panel.height,454);
  assert.equal(result.left+panel.width,312);
  assert.ok(result.maxHeight>=panel.height);
});

test('long panels use the larger available side and scroll internally',()=>{
  const view={width:360,height:260},panel={width:250,height:290};
  const up=panelPosition({top:170,bottom:206,right:132},panel,view);
  assert.equal(up.left,8);
  assert.equal(up.top,8);
  assert.equal(up.maxHeight,156);
  const down=panelPosition({top:42,bottom:78,right:300},panel,view);
  assert.equal(down.top,84);
  assert.equal(down.top+down.maxHeight,252);
});
