const destination="https://urgent-nursing-outreach.vercel.app/live-jobs.html";
Deno.serve(()=>new Response(null,{status:302,headers:{Location:destination,"Cache-Control":"no-store"}}));
