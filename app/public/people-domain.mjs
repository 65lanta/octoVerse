export const PEOPLE_FORMAT='OCTOVERSE_PEOPLE_V2';
export const PRODUCERVERSE_FORMAT='OCTOVERSE_PRODUCERVERSE_V2';
export const PEOPLE_SCHEMA_VERSION=2;
const nowIso=()=>new Date().toISOString();
const clean=value=>value==null?'':String(value).trim();
export function uuidFromSeed(seed){const text=String(seed||'entity');let h1=0x811c9dc5,h2=0x9e3779b9,h3=0x85ebca6b,h4=0xc2b2ae35;for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);h1=Math.imul(h1^c,0x01000193);h2=Math.imul(h2^c,0x27d4eb2d);h3=Math.imul(h3^c,0x165667b1);h4=Math.imul(h4^c,0x9e3779b1)}const hex=n=>(n>>>0).toString(16).padStart(8,'0'),raw=hex(h1)+hex(h2)+hex(h3)+hex(h4);return`${raw.slice(0,8)}-${raw.slice(8,12)}-5${raw.slice(13,16)}-${((parseInt(raw.slice(16,18),16)&0x3f)|0x80).toString(16).padStart(2,'0')}${raw.slice(18,20)}-${raw.slice(20,32)}`}
export function emptyPeopleStore(){return{format:PEOPLE_FORMAT,schemaVersion:PEOPLE_SCHEMA_VERSION,updatedAt:nowIso(),entities:[]}}
export function emptyProducerverseStore(){return{format:PRODUCERVERSE_FORMAT,schemaVersion:PEOPLE_SCHEMA_VERSION,updatedAt:nowIso(),entities:[]}}
export function newPeopleEntity({id,entityType='person',displayName='',roles=[],contacts={},relationships=[],sourceReferences=[],status='active',source='octoverse',lastModifiedBy='octoverse-user',createdAt=nowIso(),updatedAt=createdAt,notes=''}){return{id:id||globalThis.crypto?.randomUUID?.()||uuidFromSeed(`${source}:${entityType}:${displayName}:${createdAt}:${Math.random()}`),entityType,displayName:clean(displayName),roles:[...new Set(roles.map(clean).filter(Boolean))],contacts:{emails:[...new Set((contacts.emails||[]).map(clean).filter(Boolean))],phones:[...new Set((contacts.phones||[]).map(clean).filter(Boolean))],address:clean(contacts.address),primaryContact:clean(contacts.primaryContact)},relationships:(relationships||[]).map(item=>({...item})),sourceReferences:(sourceReferences||[]).map(item=>({...item})),status:status==='archived'?'archived':'active',source,lastModifiedBy,createdAt,updatedAt,notes:clean(notes)}}
export function upsertPeopleEntity(store,input,lastModifiedBy='octoverse-user'){if(store?.format!==PEOPLE_FORMAT)throw new Error(`Expected ${PEOPLE_FORMAT}`);const now=nowIso(),existing=(store.entities||[]).find(item=>item.id===input.id),entity=newPeopleEntity({...existing,...input,id:input.id||existing?.id,createdAt:existing?.createdAt||input.createdAt||now,updatedAt:now,lastModifiedBy,source:existing?.source||input.source||'octoverse'});if(existing)Object.assign(existing,entity);else store.entities.push(entity);store.updatedAt=now;return entity}
export function archivePeopleEntity(store,id,lastModifiedBy='octoverse-user'){const entity=(store.entities||[]).find(item=>item.id===id);if(!entity)throw new Error('People entity not found');entity.status='archived';entity.updatedAt=nowIso();entity.lastModifiedBy=lastModifiedBy;store.updatedAt=entity.updatedAt;return entity}
export function bootstrapOctobillPeople(payload,importedAt=nowIso()){const store=emptyPeopleStore(),labels=new Map();for(const row of payload?.clients||[]){const sourceId=String(row.id??''),id=uuidFromSeed(`octobill:client:${sourceId||clean(row.name).toLowerCase()}`);labels.set(sourceId,id);store.entities.push(newPeopleEntity({id,entityType:'organization',displayName:row.name||'',roles:['label'],contacts:{address:row.address||'',primaryContact:row.attn||''},sourceReferences:[{system:'octobill',collection:'clients',sourceId,importedAt}],source:'octobill-snapshot',lastModifiedBy:'octobill-snapshot-import',createdAt:importedAt,updatedAt:importedAt}))}for(const row of payload?.artists||[]){const sourceId=String(row.id??''),id=uuidFromSeed(`octobill:artist:${sourceId||clean(row.name).toLowerCase()}`),labelId=labels.get(String(row.clientId??''));store.entities.push(newPeopleEntity({id,entityType:'person',displayName:row.name||'',roles:['artist'],relationships:labelId?[{type:'signed_to',targetId:labelId}]:[],sourceReferences:[{system:'octobill',collection:'artists',sourceId,importedAt}],source:'octobill-snapshot',lastModifiedBy:'octobill-snapshot-import',createdAt:importedAt,updatedAt:importedAt}))}store.updatedAt=importedAt;return store}
export function peopleToDirectory(store){const entities=(store?.entities||[]),byId=new Map(entities.map(item=>[item.id,item]));return entities.filter(item=>item.status!=='archived').map(item=>{const signed=(item.relationships||[]).find(x=>x.type==='signed_to'),parent=signed?byId.get(signed.targetId)?.displayName||'':'';const role=item.roles?.[0]||item.entityType;return{id:item.id,sourceRecordId:item.id,type:role==='a&r'?'ar':role==='music supervisor'?'music_supervisor':role,name:item.displayName,parent,contact:item.contacts?.emails?.[0]||item.contacts?.phones?.[0]||item.contacts?.primaryContact||'',notes:item.notes||'',source:item.source||'octoverse-people'}})}
export function producerEntityFromRow(row,index=0,sourceName='Database.xlsx',timestamp=nowIso()){const producerName=clean(row.producerName??row.Producer??row.producer),legalName=clean(row.legalName??row.Name),sourceKey=producerName||legalName||`${sourceName}:${index+2}`,id=row.id||uuidFromSeed(`producerverse:${sourceName}:${index+2}:${sourceKey.toLowerCase()}`),known=new Set(['Producer','Name','PRO','Author IPI Number','Publisher','Publisher IPI','Publisher PRO','email','publisher email','phone','address','producerName','legalName','pro','authorIpiNumber','publisher','publisherIpi','publisherPro','publisherEmail']),extraSourceFields=Object.fromEntries(Object.entries(row).filter(([key])=>!known.has(key)));return{id,entityType:'person',displayName:producerName||legalName,roles:['producer'],producerGroup:/octo\s*gvng|octogvng|gvng/i.test(clean(row.producerGroup??row.group))?'OctoGVNG':'Community',contacts:{emails:[clean(row.email)].filter(Boolean),phones:[clean(row.phone)].filter(Boolean),address:clean(row.address),publisherEmail:clean(row.publisherEmail??row['publisher email'])},legalName,pro:clean(row.pro??row.PRO),authorIpiNumber:clean(row.authorIpiNumber??row['Author IPI Number']),publisher:clean(row.publisher??row.Publisher),publisherIpi:clean(row.publisherIpi??row['Publisher IPI']),publisherPro:clean(row.publisherPro??row['Publisher PRO']),sourceReferences:[{system:'spreadsheet',file:sourceName,row:index+2,importedAt:timestamp}],extraSourceFields,sourceFields:{...row},status:row.status==='archived'?'archived':'active',source:'producerverse-import',lastModifiedBy:'producerverse-import',createdAt:timestamp,updatedAt:timestamp,incomplete:!(producerName&&legalName)}}

export const DIRECTORY_GROUPS=[
  {key:'octogvng',label:'OctoGVNG'},
  {key:'ar',label:'A&Rs'},
  {key:'artist',label:'Artists'},
  {key:'producerverse',label:'ProducerVerse'},
  {key:'label',label:'Labels'},
  {key:'engineer',label:'Engineers'},
  {key:'sync',label:'Sync'},
  {key:'music_supervisor',label:'Music supervisors'}
];
export function directoryGroupKey(entry){
  const type=clean(entry?.type).toLowerCase();
  if(type==='producer')return /octo\s*gvng|octogvng|gvng/i.test(clean(entry?.producerGroup))?'octogvng':'producerverse';
  return DIRECTORY_GROUPS.some(group=>group.key===type)?type:null;
}
export function groupDirectoryEntries(entries,{query='',visible=DIRECTORY_GROUPS.map(group=>group.key)}={}){
  const q=clean(query).toLowerCase(),allowed=new Set(visible),groups=new Map(DIRECTORY_GROUPS.map(group=>[group.key,[]]));
  for(const entry of entries||[]){
    const key=directoryGroupKey(entry);
    if(!key||!allowed.has(key))continue;
    const haystack=[entry.name,entry.type,entry.parent,entry.contact,entry.notes,entry.producerGroup].map(clean).join(' ').toLowerCase();
    if(q&&!haystack.includes(q))continue;
    groups.get(key).push(entry);
  }
  return DIRECTORY_GROUPS.filter(group=>allowed.has(group.key)).map(group=>({...group,entries:groups.get(group.key).sort((a,b)=>clean(a.name).localeCompare(clean(b.name),undefined,{sensitivity:'base'}))}));
}
