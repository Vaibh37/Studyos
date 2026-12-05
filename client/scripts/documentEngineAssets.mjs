import { createRequire } from "node:module";
import { dirname,resolve,extname } from "node:path";
import { cp,readFile } from "node:fs/promises";
const require=createRequire(import.meta.url);
const root=dirname(require.resolve("pdfjs-dist/package.json"));
const version=require("pdfjs-dist/package.json").version;
const folders=["cmaps","standard_fonts","wasm","iccs"];
const mime={".wasm":"application/wasm",".mjs":"text/javascript",".ttf":"font/ttf",".bcmap":"application/octet-stream",".icc":"application/octet-stream",".pfb":"application/octet-stream"};
// Serve the parser's bundled resources from this same origin, never a CDN.
// The production static files are emitted even in the isolated E2E build.
export function documentEngineAssets(){
  return {
    name:"studyos-document-engine-assets",
    configureServer(server){
      server.middlewares.use(async(req,res,next)=>{
        const prefix="/document-engine/"+version+"/";
        const path=(req.url||"").split("?")[0];
        const match=path.startsWith(prefix)?path.slice(prefix.length).match(/^([a-z_]+)\/([a-zA-Z0-9_.-]+)$/):null;
        if(!match||!folders.includes(match[1])||match[2].startsWith("."))return next();
        try{
          const bytes=await readFile(resolve(root,match[1],match[2]));
          res.setHeader("Content-Type",mime[extname(match[2])]||"application/octet-stream");
          res.end(bytes);
        }catch{res.statusCode=404;res.end("Not found");}
      });
    },
    async writeBundle(options){
      const target=resolve(options.dir||"dist","document-engine",version);
      await Promise.all(folders.map(folder=>cp(resolve(root,folder),resolve(target,folder),{recursive:true})));
      await cp(resolve(root,"LICENSE"),resolve(target,"LICENSE"));
    },
  };
}
