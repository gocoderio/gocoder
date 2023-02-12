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
        
	const userData =  await env.LOGIN.get(user)
	const proData =  await env.PRO.get(user)
	var data=JSON.stringify(userData)
	console.log("userData1!",data)
	console.log("userData2!",userData)
	console.log("proData!",proData)
        //let cookie = `user=${JSON.stringify(userData)}; Max-Age=3600; Path=/`
  let jdata=JSON.parse(userData)
  let jid=jdata.id

  let cookies = [];
  cookies.push(`user=${jid}; Max-Age=3600; Path=/;`);

//  let cookie = `user=${jid}; Max-Age=3600; Path=/;`
  if (proData!=""){
    //cookie = cookie + ` pro=${userData}; Max-Age=3600; Path=/;` //paid user, so set the pro cookie 
    //cookie = `bs=57; Max-Age=3600; Path=/; pro=${jid}; Max-Age=3600; Path=/; `+ cookie    //paid user, so set the pro cookie 
    cookies.push(`pro=${jid}; Max-Age=3600; Path=/;`); //add another cookie
  }

  var headers = {
    'Set-Cookie': 'cookie1=value1; Max-Age=3600',
    'Set-Cookie': 'cookie2=value2; Max-Age=3600',
    'Set-Cookie': 'cookie3=value3; Max-Age=3600',
    'Location': '/'
};

//headers['Set-Cookie'] = 'cookie4=value4; Max-Age=3600';
  console.log("headers=",headers)
  return new Response('', {
    status: 301,
    headers: headers
  })
    
  //    } catch (e) {
    //    console.error("error=",e)
      //  return new Response(`Login error ${e}`, { status: 500 })
     // }

    }
  
}
