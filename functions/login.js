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
	const value1 =  await env.ID.list()
	console.log("list1=",value1)
        var id=code //later we will xor it or something, but for now it is the userid
	const user = await env.ID.get(id) //id to username lookup table
	console.log("user=",user)
        
	const userData =  await env.LOGIN.get(user) //this is json
	const proData =  await env.PRO.get(user)
	var data=JSON.stringify(userData)
	console.log("userData1!",data)
	console.log("userData2!",userData)
	console.log("proData!",proData)
        //let cookie = `user=${JSON.stringify(userData)}; Max-Age=3600; Path=/`
  let jdata=JSON.parse(userData)
  let jid=jdata.id

  
  let user_cookie = `user=${jid}; Path=/;`
  let role_cookie = `role=free; Path=/;`

  if (proData!=""){
    //cookie = cookie + ` pro=${userData}; Max-Age=3600; Path=/;` //paid user, so set the pro cookie 
    role_cookie = `role=${proData}; Max-Age=3600; Path=/; `    //paid user, so set the pro cookie 
  }
  console.log("cookie=",cookie)
  return new Response('', {
    status: 301,
    headers: {
      'Set-Cookie': user_cookie,
      'Set-Cookie': role_cookie,
      'Location': '/'
    }
  })
    
  //    } catch (e) {
    //    console.error("error=",e)
      //  return new Response(`Login error ${e}`, { status: 500 })
     // }

    }
  
}
