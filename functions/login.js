export async function onRequest(context) {
    const { request, env } = context
  //async fetch(request) { 
    const url = new URL(request.url)
    if (url.pathname === '/login') {
      let code = url.searchParams.get('code')
      if (!code) {
        return new Response('Code not found in URL', { status: 400 })
      }
      console.log("REQUEST HEADERS=")
      request.headers.forEach((value, key) => {
          console.log(key, value)
      });

//      try {
        //const value1 = await env.ID.get(code);
      ////  let namespace = await STORAGE.get('ID')
        //const KV = env.ID;
	      const value1 =  await env.ID.list()
	      console.log("list1=",value1)
	      
        //console.log("getting ",username)
	      //KV.put(username,JSON.stringify(userData))
        var id=code //later we will xor it or something, but for now it is the userid
	      const user = await env.ID.get(id) //id to username lookup table
	      console.log("user=",user)
        
//        var user = "dougwatson"
	      const userData =  await env.TODO.get(user)
       
	//        var userData="foo"
	var data=JSON.stringify(userData)
	      console.log("userData=",data)
        let cookie = `user=${data}; Max-Age=3600; Path=/`
        return new Response('', {
          status: 301,
          headers: {
	          'Set-Cookie': cookie,
	          'Location': '/'
          }
        })
    
  //    } catch (e) {
    //    console.error("error=",e)
      //  return new Response(`Login error ${e}`, { status: 500 })
     // }

    }
  
}
