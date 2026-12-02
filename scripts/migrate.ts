import {readdir,readFile} from 'node:fs/promises';
import {connect} from '../src/shared/adapters/postgres/database.js';
const url=process.env.DATABASE_URL;
if(!url)throw new Error('Define DATABASE_URL en el entorno; no escribas credenciales en el repositorio.');
const connection=connect(url);
try {
  const directory=new URL('../migrations/',import.meta.url);
  const files=(await readdir(directory))
    .map(name=>({name,version:/^(\d+)_.*\.sql$/.exec(name)?.[1]}))
    .filter((file):file is {name:string;version:string}=>file.version!==undefined)
    .sort((left,right)=>Number(left.version)-Number(right.version));
  await connection.database.transaction(async tx=>{
    await tx.query('SELECT pg_advisory_xact_lock(7472617)');
    await tx.query('CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY,applied_at timestamptz NOT NULL DEFAULT now())');
    const appliedVersions:number[]=[];
    for(const file of files) {
      const version=Number(file.version);
      const applied=await tx.query('SELECT version FROM schema_migrations WHERE version=$1',[version]);
      if(applied.length)continue;
      const sql=await readFile(new URL(file.name,directory),'utf8');
      await tx.query(sql);
      appliedVersions.push(version);
    }
    console.log(appliedVersions.length
      ?`Migraciones aplicadas: ${appliedVersions.join(', ')}.`
      :'No hay migraciones pendientes.');
  });
}finally{await connection.close();}
