import { dispatch } from "../server.mjs";

// Public, credential-free planning endpoint for an isolated Vercel project.
// No live StudyOS API access. Keep browser origins denied and hosts exact.
export function makeHandler({ allowedHosts = [] } = {}) {
  const hosts = new Set(allowedHosts.filter(h=>typeof h==="string" && /^[a-z0-9][a-z0-9.-]*$/i.test(h)));
  const limit=32*1024;
  const versions=new Set(["2025-03-26","2025-06-18","2025-11-25"]);
  return async (req,res)=>{
    const send=(status,data)=>{
      res.setHeader("Cache-Control","no-store");
      res.setHeader("X-Content-Type-Options","nosniff");
      res.setHeader("Content-Type","application/json; charset=utf-8");
      res.statusCode=status;
      res.end(data===undefined ? undefined : JSON.stringify(data));
    };
    if(req.headers.origin!==undefined || !hosts.has(req.headers.host))
      return send(403,{error:"Origin or host not allowed"});
    if(req.method!=="POST"){
      res.setHeader("Allow","POST");
      return send(405,{error:"Only POST supported"});
    }
    if(String(req.headers["content-type"]||"").split(";")[0].trim().toLowerCase()!=="application/json")
      return send(415,{error:"Expected application/json"});
    const accepted=String(req.headers.accept||"").split(",").map(x=>x.trim().split(";")[0]);
    if(!accepted.includes("application/json")&&!accepted.includes("*/*"))
      return send(406,{error:"Expected application/json response support"});
    if(req.headers["mcp-protocol-version"]!==undefined && !versions.has(req.headers["mcp-protocol-version"]))
      return send(400,{error:"Unsupported protocol version"});
    const declared=req.headers["content-length"];
    if(declared!==undefined && (!/^\d+$/.test(declared)||Number(declared)>limit))
      return send(413,{error:"Request too large"});
    try{
      let body=req.body;
      if(body===undefined){
        const chunks=[];let length=0;
        for await(const chunk of req){
          length+=chunk.length;
          if(length>limit)return send(413,{error:"Request too large"});
          chunks.push(chunk);
        }
        body=Buffer.concat(chunks).toString("utf8");
      }
      if(Buffer.isBuffer(body)) body=body.toString("utf8");
      if(typeof body==="string"){
        if(Buffer.byteLength(body)>limit)return send(413,{error:"Request too large"});
        body=JSON.parse(body);
      } else if(Buffer.byteLength(JSON.stringify(body)??"")>limit) return send(413,{error:"Request too large"});
      const reply=dispatch(body);
      return reply===null?send(202):send(200,reply);
    }catch{return send(400,{jsonrpc:"2.0",id:null,error:{code:-32700,message:"Parse error"}});}
  };
}
export default makeHandler({allowedHosts:[process.env.VERCEL_URL,process.env.VERCEL_PROJECT_PRODUCTION_URL]});
