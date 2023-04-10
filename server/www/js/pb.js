// pocketbase client
let client = null;
const redirectUrl = 'https://gocoder.io/redirect.html';

// login / signup
let showLogin = false;
let email = null;
let password = null;
let passwordConfirm = null;
let loginMessage = null;
let signupMessage = null;

// lists data
let lists = [];
let newListName = '';
let selectedList = null;

// items data
let items = null;
let newItem = null;

async function init() {
    // initialize pocketbase
    client = new PocketBase('https://gocoder.io');

    // capture invalid token
    client.afterSend = function (response, data) {
        if (response.status === 401) {
            showLogin = true;
        }
        return data;
    };

    // if user is not logged in, show login / signup page
    if (!window.localStorage.getItem('pocketbase_auth')) {
        showLogin = true;
        return;
    }

    // resume session
    const auth = JSON.parse(window.localStorage.getItem('pocketbase_auth'));
    client.authStore.save(auth.token, auth.model);

    // fetch todo lists
    await getLists();

    // suscribe to live update events
    await subscribeToLists();
}

// login
async function login() {
  
    const authData = await pb.collection('users').authWithPassword(
        email,
        password,
    );
//    const user = await client.users.authViaEmail(email, password);
    await getLists();
    await subscribeToLists();
    showLogin = false;
    email = '';
    password = '';
    console.log("authStore=",pb.authStore.isValid);
}

// signup
async function signup() {
  try {
    const user = await client.users.create({
      email: email,
      password: password,
      passwordConfirm: passwordConfirm
    });
    email = '';
    password = '';
    passwordConfirm = '';
    signupMessage = 'Success! Please, login.';
  } catch (err) {
    signupMessage = err.data.message;
    if (err.data.data.email) signupMessage += ` Email: ${err.data.data.email.message}`;
    if (err.data.data.password) signupMessage += ` Password: ${err.data.data.password.message}`;
    if (err.data.data.passwordConfirm) signupMessage += ` Password Confirm: ${err.data.data.passwordConfirm.message}`;
  }
}

// logout
async function pbLogout(doc) {
    console.log("authStore1=",pb.authStore.isValid);
    pb.authStore.clear();
    showLogin = true;
    document.cookie = 'pb_auth =; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;'; //clear cookie
      
    console.log("authStore2=",pb.authStore.isValid);
    doc.querySelector("#popout").style.visibility="hidden";
    doc.getElementById("userPanel").style.display="none";
    doc.getElementById("payPanel").style.display="none";
    //doc.querySelector("#leetcodeLink").removeAttribute("href");
    //doc.querySelector("#proLink").removeAttribute("href");


    doc.querySelectorAll(".loginLink").forEach(function(element) {
        // Clone and replace the element without event listeners
        //const trimmedEmail = authData.record.email.split("@")[0];
        //element.innerHTML="<b>"+trimmedEmail+"<b>";
        element.innerHTML='<span class="button signup-button rounded secondary-btn raised">Sign up</span>'

        var clonedElement = element.cloneNode(true);
        element.parentNode.replaceChild(clonedElement, element);
        
        clonedElement.addEventListener("click", function() {
            //stripeIntent(pb.collection("users").client.authStore.baseModel.email)
            doc.querySelector('#loginPanel').style.display="block";
            //doc.querySelector('#userPanelFrame').src = "https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
        });
    });
    doc.querySelectorAll(".login").forEach(function(element) {
        element.style.display="block";
    });
    doc.querySelectorAll(".appLink").forEach(function(element) {
        // Clone and replace the element without event listeners
        //const trimmedEmail = authData.record.email.split("@")[0];
        //element.innerHTML="<b>"+trimmedEmail+"<b>";
        //element.innerHTML='<span class="button signup-button rounded secondary-btn raised">Login</span>'
        var clonedElement = element.cloneNode(true);
        element.parentNode.replaceChild(clonedElement, element); //this removes the onclick event listener
        
        //clonedElement.addEventListener("click", function() {
        //    doc.querySelector('#loginPanel').style.display="block";
        //    //doc.querySelector('#userPanelFrame').src = "https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
        //});
    });
 
}

// lists functions
async function subscribeToLists() {
  client.realtime.subscribe('list', e => {
    if (e.action === 'create') lists.push(e.record);
    else if (e.action === 'delete') {
      lists = lists.filter(l => l.id !== e.record.id);
    }
  });
}

async function getLists() {
  const { items } = await client.records.getList('list');
  lists = items;
}

async function createList() {
  try {
    const record = await client.records.create('list', {
      name: newListName,
      userID: client.authStore.baseModel.id
    });
    newListName = '';
  } catch (err) {
    console.log('ERR', err);
  }
}

async function deleteList(list) {
  try {
    await client.records.delete('list', list.id);
  } catch (err) {
    console.log('ERR', err);
  }
}

///////////////////////////////

function showSignupPanel() {
    //this works, it gets called when the user clicks on the login link
    document.querySelector('#signupPanel').style.display="block";
}
function showLoginPanel() {
    document.querySelector('#loginPanel').style.display="block";
}
function showUserPanel() {
    document.querySelector('#userPanel').style.display="block";
}
function showPayPanel(price_id) {
    //stripeIntent(pb.collection("users").client.authStore.baseModel.email)
    console.log("price_id=",price_id)
    console.log("customer_id=",pb.authStore.baseModel.customer_id)
    console.log("makePayPanel(",pb.authStore.baseModel.customer_id,price_id,")")
    makePayPanel(pb.authStore.baseModel.customer_id,price_id)
    document.querySelector('#payPanel').style.display="block";
}

async function loadLinks(doc) {
    const authMethods = await pb.collection('users').listAuthMethods();
    const listItems = [];

    for (const provider of authMethods.authProviders) {
        const $li = $(`<li><a>Login with ${provider.name}</a></li>`);

        $li.find('a')
            .attr('href', provider.authUrl + redirectUrl)
            .data('provider', provider)
            .click(function () {
                // store provider's data on click for verification in the redirect page
                localStorage.setItem('provider', JSON.stringify($(this).data('provider')));
            });

        listItems.push($li);
    }
//    return listItems;
    console.log("listItems.length=",listItems.length,"listItems=",listItems)
    if(listItems.length>0) {
        doc.querySelector('#signupList').innerHTML= listItems;
        doc.querySelector('#loginList').innerHTML= listItems;
    // doc.querySelector('#loginList').innerHTML=(listItems.length ? listItems : '<li>No OAuth2 providers.</li>');
            //$('#loginList').html(listItems.length ? listItems : '<li>No OAuth2 providers.</li>');
    }
}

//loadLinks(document); //also on the www page


async function pbLogin(doc) {
    const email=doc.querySelector('#loginEmail').value
    const password=doc.querySelector('#loginPassword').value
    const authData = await pb.collection('users').authWithPassword(email,password);
    //if authData.
    console.log("login=",authData);
    console.log("email=",authData.record.email);
    if (authData.record.email) {
        loggedIn(email,doc) //setup all the links for a logged in user
        document.cookie = pb.authStore.exportToCookie({ httpOnly: false });
    
    }
}

function loggedIn(email,doc){
    doc.querySelector("#loginPanel").style.display="none";
    doc.querySelector("#signupPanel").style.display="none";

    doc.querySelectorAll(".login").forEach(function(element) {
        element.style.display="none";
    });
    doc.querySelectorAll(".logout").forEach(function(element) {
        element.style.display="block";
    });

    //need to check if the user is a pro user ...TODO
    if (pb?.authStore?.baseModel?.plan !== undefined && pb.authStore.baseModel.plan !== '') {
        console.log("user plan!=",pb.authStore.baseModel.plan)
        //scroll to the app popout button
        //scrollToSection("demo",null)

        const targetElement = doc.getElementById("demo"); //scroll to the popup button
        if(targetElement){
            // Get the element's distance from the top of the viewport
            const elementTop = targetElement.getBoundingClientRect().top;
            // Calculate the scroll position by adding the current scroll position to the element's distance from the top
            //const scrollToPosition = window.pageYOffset + elementTop;
            // Scroll to the desired position
            //doc.window.scrollTo({ top: scrollToPosition, behavior: 'smooth' });


            // Calculate the scroll position by adding the current scroll position to the element's distance from the top
            const scrollToPosition = doc.documentElement.scrollTop + elementTop;
            console.log("scrollToPosition=",scrollToPosition)
            // Scroll to the desired position
            doc.documentElement.scroll({ top: scrollToPosition, behavior: 'smooth' });


            //const elementPosition = element.getBoundingClientRect().top;
            //const containerPosition = scrollContainer.getBoundingClientRect().top;
            ////const scrollOffset = elementPosition - containerPosition -40; //-20 so we can still see the prior question
            //const scrollOffset = elementPosition - containerPosition; 
            //element.style.textDecorationLine = "underline";
            //scrollContainer.scrollBy({ top: scrollOffset, behavior: 'instant' });
        }
        doc.querySelector("#popout").style.visibility="visible"; 
    }else{
        //doc.querySelector("#payPanel").style.display="block"; //not on a plan yet
    }
    //doc.querySelector("#signupButton").innerHTML=record.email;
        
    //doc.querySelector("#leetcodeLink").href="https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
    //doc.querySelector("#proLink").href="https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
    doc.querySelectorAll(".loginLink").forEach(function(element) {
        // Clone and replace the element without event listeners
        const trimmedEmail = email.split("@")[0];
        element.innerHTML="<b>"+trimmedEmail+"<b>";
        element.onclick = null

        var clonedElement = element.cloneNode(true);
        element.parentNode.replaceChild(clonedElement, element);
        clonedElement.removeAttribute('href'); //so the panel does not scroll before opening, just open where it is
        clonedElement.addEventListener("click", function() {
            doc.querySelector('#userPanel').style.display="block";
            //doc.querySelector('#userPanelFrame').src = "https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
        });
    });
    doc.querySelectorAll(".appLink").forEach(function(element) {
        element.onclick = null
        console.log("clone and replace element=",element)
        // Clone and replace the element without event listeners
        //const trimmedEmail = authData.record.email.split("@")[0];
        //element.innerHTML="<b>"+trimmedEmail+"<b>";
        //element.innerHTML='<span class="button signup-button rounded secondary-btn raised">Login</span>'
        var clonedElement = element.cloneNode(true);
        element.parentNode.replaceChild(clonedElement, element); //this removes the onclick event listener
        
        //clonedElement.addEventListener("click", function() {
        //    doc.querySelector('#loginPanel').style.display="block";
        //    //doc.querySelector('#userPanelFrame').src = "https://buy.stripe.com/test_cN2cQm2ex0b75oc8ww";
        //});
    });

    //now really do it
    doc.querySelector("#leetcodeLink").onclick = function() {
        //stripe_id
        //doc.querySelector('#payPanel').style.display="block";
        console.log("====================================")
        console.log("=================Basic Leetcode===================")
        console.log("price_id=",this.getAttribute("price_id"))
        showPayPanel(this.getAttribute("price_id"))
    };
      
    doc.querySelector("#proLink").onclick = function() {
        console.log("====================================")
        console.log("================Pro====================")
        console.log("price_id=",this.getAttribute("price_id"))
       
        showPayPanel(this.getAttribute("price_id"))
    };

}
async function pbSignup(doc) {
    const email = doc.querySelector('#signupEmail').value;
    const password = doc.querySelector('#signupPassword').value;
    const passwordConfirm = doc.querySelector('#signupPasswordConfirm').value;
    const data = {
        //"username": "test_username",
        "email": email,
        "emailVisibility": true,
        "password": password,
        "passwordConfirm": passwordConfirm,
        "name": "test",
        "ref": getQueryParam('ref')
    };

    const record = await pb.collection('users').create(data);
    console.log("### ref=",getQueryParam('ref'))
    console.log("pb.collection('users').create(data) record=",record)
    await pb.collection('users').requestVerification(email); //(optional) send an email verification request
    
    //const authData = await pb.collection('users').authWithPassword(email,password);
    console.log("signup record.email=",record.email)
    if (record.email) {
        document.cookie = pb.authStore.exportToCookie({ httpOnly: false });
        console.log("set signup cookie document.cookie=",document.cookie)
        loggedIn(email,doc) //setup all the links for a logged in user
        /*
        doc.querySelector("#popout").style.visibility="visible";
        doc.querySelector("#signupPanel").style.display="none";
        doc.querySelector("#signupButton").innerHTML=record.email;
        
        doc.querySelectorAll(".loginLink").forEach(function(element) {
            const trimmedEmail = record.email.split("@")[0];
            element.innerHTML="<b>"+trimmedEmail+"<b>";
            var clonedElement = element.cloneNode(true);
            element.parentNode.replaceChild(clonedElement, element);

            clonedElement.addEventListener("click", function() {
                doc.querySelector('#userPanel').style.display="block";

            });
        });
        */
    }
}




