import assert from 'node:assert/strict';
import {PEOPLE_FORMAT,PRODUCERVERSE_FORMAT,DIRECTORY_GROUPS,emptyPeopleStore,emptyProducerverseStore,newPeopleEntity,upsertPeopleEntity,archivePeopleEntity,bootstrapOctobillPeople,peopleToDirectory,producerEntityFromRow,uuidFromSeed,directoryGroupKey,groupDirectoryEntries} from '../app/public/people-domain.mjs';

const stamp='2026-01-01T00:00:00Z';
const seeded=bootstrapOctobillPeople({clients:[{id:'c1',name:'Alamo',address:'Atlanta',attn:'A&R',rates:{secret:100},lateFee:250}],artists:[{id:'a1',name:'Artist',clientId:'c1',lastService:'private',po:'billing-only'}],invoices:[{id:'i1'}],business:{account:'secret'}},stamp);
assert.equal(seeded.format,PEOPLE_FORMAT);
assert.equal(seeded.entities.length,2);
assert.ok(seeded.entities.every(x=>/^[0-9a-f-]{36}$/.test(x.id)&&x.updatedAt&&x.source&&x.lastModifiedBy));
assert.equal(seeded.entities[0].roles[0],'label');
assert.equal(seeded.entities[1].relationships[0].targetId,seeded.entities[0].id);
assert.deepEqual(seeded.entities[0].sourceReferences[0],{system:'octobill',collection:'clients',sourceId:'c1',importedAt:stamp});
const text=JSON.stringify(seeded);
for(const forbidden of ['rates','lateFee','lastService','invoices','account','billing-only'])assert.equal(text.includes(forbidden),false,forbidden);
const store=emptyPeopleStore();const id=uuidFromSeed('octoverse:artist:test');
upsertPeopleEntity(store,newPeopleEntity({id,displayName:'New Artist',roles:['artist'],source:'octoverse'}));
assert.equal(store.entities[0].id,id);archivePeopleEntity(store,id);assert.equal(store.entities[0].status,'archived');assert.equal(peopleToDirectory(store).length,0);
const producers=emptyProducerverseStore();const row=producerEntityFromRow({Producer:'Beat Name',Name:'Legal Name',PRO:'BMI','Author IPI Number':'123',Column1:'extra'},0,'Database.xlsx',stamp);producers.entities.push(row);
assert.equal(producers.format,PRODUCERVERSE_FORMAT);assert.equal(row.roles[0],'producer');assert.equal(row.extraSourceFields.Column1,'extra');assert.equal(row.sourceFields['Author IPI Number'],'123');
const duplicateNameA=producerEntityFromRow({Producer:'Same Name'},0,'Database.xlsx',stamp),duplicateNameB=producerEntityFromRow({Producer:'Same Name'},1,'Database.xlsx',stamp);
assert.notEqual(duplicateNameA.id,duplicateNameB.id);
const roster=[
  {name:'Zulu',type:'artist'},
  {name:'Alpha',type:'artist'},
  {name:'Kiebii',type:'producer',producerGroup:'OctoGVNG'},
  {name:'Slice',type:'producer',producerGroup:'Community'},
  {name:'Avery',type:'ar'}
];
assert.equal(directoryGroupKey(roster[2]),'octogvng');
assert.equal(directoryGroupKey(roster[3]),'producerverse');
const grouped=groupDirectoryEntries(roster,{visible:['octogvng','ar','artist','producerverse']});
assert.deepEqual(grouped.map(group=>group.key),['octogvng','ar','artist','producerverse']);
assert.deepEqual(grouped.find(group=>group.key==='artist').entries.map(entry=>entry.name),['Alpha','Zulu']);
assert.equal(DIRECTORY_GROUPS.length,8);
console.log('PASS People/ProducerVerse stable IDs, source references, privacy scope, grouping, alphabetical order, archive, and compatibility');
