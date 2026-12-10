//this runs at the bottom of every page
//needs to match util.js from www.gocoder.io
document.addEventListener('DOMContentLoaded', async () => {
    checkUser()
})

function logout() {
  // Get the cookie name
  var cookieName = "user"; 
  // Set the cookie value to an empty string
  document.cookie = cookieName + "=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
  location.reload();
}
function checkPro(){
    var pro=false
    var cookies = document.cookie.split(';');
    for (var i = 0; i < cookies.length; i++) {
        var cookie = cookies[i].trim();
        if (cookie.startsWith('user=')) {
            var user = JSON.parse(cookie.substring(5));
            if (user.level=="pro"){
                pro=true
            }
        }
    }
    return pro
}
//will need to do this more often- not just when /login is called
function checkUser(){
    // Read all cookies as an array of strings
    var cookies = document.cookie.split(';');
    console.log("cookies=================================",cookies)
    // Iterate over the cookies
    for (var i = 0; i < cookies.length; i++) {
        // Trim leading whitespace from the cookie string
        var cookie = cookies[i].trim();

        // Check if the cookie starts with "user="
        if (cookie.startsWith('user=')) {
            // Parse the cookie string as a JSON object
            var user = JSON.parse(cookie.substring(5));
	    
            // Log the "login" value to the console
            console.log("logins=",user.login);
	    if (document.querySelector('#loginPage')){
    		document.querySelector('#loginPage').style.display="none"
       		document.querySelector('#userPage').style.display="block"
	    }
        if (checkPro()){
            console.log("pro- enable findBugs")
            findBugs=document.querySelector('#findBugs')
            if (findBugs){
                findBugs.style.display="inline-block"
            }
            proItems=document.querySelectorAll('.PRO')
            if (proItems){
                console.log("pro- enable PRO items")
            
                for (var i = 0; i < proItems.length; i++) {
                    console.log("pro- i=",i,"item=",item)
            
                    var item = proItems[i];
                    //item.innerHTML='<i style="color:#999">PRO</i>' //commented out the PRO text
                    //item.style.color="#2ECC71"
                }
            }   
        }
//	    var formUser=document.querySelector("#appForm input[name='user']")
//	    if ( formUser ) {
//		formUser.value=user.login
//		var formCode=document.querySelector("#appForm input[name='code']")
//		formCode.code=user.id
//	    }
	    var appLinks=document.querySelectorAll('.appLink')
	    if (appLinks){
		for (var i = 0; i < appLinks.length; i++) {
		    var link = appLinks[i];
		    
		    link.style.display="block"
		    link.href="https://gocoder.io/login?code="+user.id //was app.gocoder.io, this may not work

		}	    
	    }

	    links = document.querySelectorAll('.loginLink')
	    for (var i = 0; i < links.length; i++) {
		var link = links[i];
		link.innerHTML="<strong>"+user.login+"<strong>"
	    }	    
	    
	    links = document.querySelectorAll('a[href="/signup"]')
	    for (var i = 0; i < links.length; i++) {
		var link = links[i];
		link.style.display="none";
	    }
            // Break out of the loop
            break;
        }
    }
}
