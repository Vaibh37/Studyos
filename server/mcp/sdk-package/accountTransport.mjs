import { createMcpHandler, McpServer, fromJsonSchema } from "@modelcontextprotocol/server";
import accountTools from "../accountTools.js";
import { protectedResourceMetadata } from "../accountAuthorization.mjs";

const readOnlyNames=new Set(["get_workspace_overview","list_tasks","get_task"]);
const readOnlyScopes=["studyos:overview:read","studyos:tasks:read"];
const taskWriteNames=new Set(["create_task","update_task"]);

// The caller supplies the existing real account authorization and bounded
// owner-scoped runner. This module never issues tokens.
// Discovery advertises only tool definitions; every call goes through the
// runner and its persisted grant and Firebase account checks.
export function createAccountTransport({issuer,resource,run,taskWrites=false,workspaceAccess=false}){
  const endpoint=new URL(resource);
  if(endpoint.protocol!=="https:"||endpoint.username||endpoint.password||endpoint.hash||endpoint.search||endpoint.href!==resource||typeof run!=="function")throw Error("Invalid MCP transport configuration");
  const tools=accountTools.toolDefinitions.filter(tool=>readOnlyNames.has(tool.name)||(taskWrites&&taskWriteNames.has(tool.name))||(workspaceAccess&&accountTools.workspaceToolScope(tool.name)));
  const allowedScopes=[...readOnlyScopes,...(taskWrites?["studyos:tasks:write"]:[]),
    ...(workspaceAccess?[accountTools.workspaceReadScope,accountTools.workspaceWriteScope]:[])];
  const metadata=protectedResourceMetadata({issuer,resource,allowedScopes});
  const metadataUrl=endpoint.origin+"/.well-known/oauth-protected-resource"+endpoint.pathname;
  const handler=createMcpHandler(({requestInfo})=>{
    const server=new McpServer({name:"StudyOS Account",version:"0.1.0"});
    const header=requestInfo?.headers.get("authorization");
    const bearer=typeof header==="string"&&header.startsWith("Bearer ")?header.slice(7):undefined;
    for(const tool of tools){
      const scope=workspaceAccess&&accountTools.workspaceToolScope(tool.name);
      server.registerTool(tool.name,{
        title:tool.title,description:tool.description,inputSchema:fromJsonSchema(tool.inputSchema),
        annotations:tool.annotations,_meta:scope?{securitySchemes:[{type:"oauth2",scopes:[scope]}]}:tool._meta
      },async args=>run(tool.name,args,bearer));
    }
    return server;
  },{responseMode:"json",maxRequestBodySize:64*1024});
  function respond(body,status=200){
    return Response.json(body,{status,headers:{"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer"}});
  }
  return Object.freeze({
    metadataUrl,
    async fetch(request){
      const url=new URL(request.url);
      const host=request.headers.get("host");
      if(url.origin!==endpoint.origin||(host!==null&&host!==endpoint.host)||request.headers.has("origin"))return respond({message:"Invalid MCP request origin."},403);
      if(url.href===metadataUrl&&["GET","HEAD"].includes(request.method)){
        if(request.method==="HEAD")return new Response(null,{headers:{"content-type":"application/json","cache-control":"no-store"}});
        return respond(metadata);
      }
      if(url.href!==resource)return respond({message:"Not found."},404);
      if(request.method!=="POST")return respond({message:"Only stateless MCP requests are supported."},405);
      if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json")return respond({message:"JSON required."},415);
      try{
        const result=await handler.fetch(request);
        const headers=new Headers(result.headers);
        headers.set("cache-control","no-store");
        headers.set("referrer-policy","no-referrer");
        headers.set("x-content-type-options","nosniff");
        return new Response(result.body,{status:result.status,headers});
      }catch{return respond({message:"MCP request could not be completed."},500);}
    },
    close:()=>handler.close()
  });
}
