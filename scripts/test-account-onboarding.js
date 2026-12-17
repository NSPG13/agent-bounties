const test=require('node:test'),assert=require('node:assert/strict');
const onboarding=require('../site/account-onboarding.js');

test('intent selects the required questionnaire branches',()=>{
  assert.deepEqual(onboarding.steps('buy_result'),['intent','profile_type','project_types','discovery_source']);
  assert.deepEqual(onboarding.steps('work_earn'),['intent','profile_type','skills','discovery_source']);
  assert.deepEqual(onboarding.steps('both'),['intent','profile_type','project_types','skills','discovery_source']);
});
test('submission uses exactly the agreed JSON keys and excludes inactive choices',()=>{
  const draft={intent:'buy_result',profile_type:'business',project_types:['software_web','software_web'],skills:['ai_agents'],discovery_source:'google_search',other_note:'not sent'};
  assert.deepEqual(onboarding.payload(draft),{intent:'buy_result',profile_type:'business',project_types:['software_web'],skills:[],discovery_source:'google_search',other_note:null});
  assert.deepEqual(onboarding.payload({...draft,intent:'work_earn',profile_type:'agent',discovery_source:'other',other_note:'  Agent directory  '}),{intent:'work_earn',profile_type:'agent',project_types:[],skills:['ai_agents'],discovery_source:'other',other_note:'Agent directory'});
});
test('both requires at least one project type and skill, and other note stays optional',()=>{
  const draft={intent:'both',profile_type:'individual',project_types:['research_data'],skills:['data_research'],discovery_source:'other',other_note:''};
  assert.equal(onboarding.payload(draft).other_note,null);
  assert.throws(()=>onboarding.payload({...draft,project_types:[]}));
  assert.throws(()=>onboarding.payload({...draft,skills:[]}));
});
test('invalid choices cannot reach the onboarding endpoint',()=>{
  const draft={intent:'buy_result',profile_type:'business',project_types:['software_web'],skills:[],discovery_source:'github',other_note:''};
  for(const update of [{intent:'admin'},{profile_type:'owner'},{project_types:['unknown']},{discovery_source:'email'}])assert.throws(()=>onboarding.payload({...draft,...update}));
  assert.throws(()=>onboarding.payload(onboarding.blank()));
});
test('optional note supports 300 Unicode characters and rejects over-limit data',()=>{
  const draft={intent:'work_earn',profile_type:'agent',project_types:[],skills:['ai_agents'],discovery_source:'other',other_note:'😀'.repeat(300)};
  assert.equal(Array.from(onboarding.payload(draft).other_note).length,300);
  assert.throws(()=>onboarding.payload({...draft,other_note:'😀'.repeat(301)}));
});
test('a saved profile seeds only supported choices and plain note text',()=>{
  assert.deepEqual(onboarding.cleanProfile({intent:'both',profile_type:'business',project_types:['software_web','software_web','unknown'],skills:['ai_agents'],discovery_source:'other',other_note:'<script>example</script>',admin:true}),{intent:'both',profile_type:'business',project_types:['software_web'],skills:['ai_agents'],discovery_source:'other',other_note:'<script>example</script>'});
  assert.deepEqual(onboarding.cleanProfile(null),onboarding.blank());
});
