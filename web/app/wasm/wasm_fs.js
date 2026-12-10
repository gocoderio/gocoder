//main javascript
const encoder = new TextEncoder('utf-8'); //dupes, but needed
const decoder = new TextDecoder('utf-8'); //
var filesystem = {};
var backPath
let workingDirectory = '/';
var buttonFocusIndex = 0 //used to keep track of which button is focused in the file menu

function ls(path){
    //console.log("FUNC ls(",path,")")
    arr=goLs(path)
    //console.log("count=",arr.length)
    return arr
}

function saveFile(){
    //be careful about starting recursive loop here, 
    //this gets called by pathOpen
    var filename=document.getElementById('fileName').getAttribute('title')
    if (filename.length==0){
        console.log("saveFile() filename is undefined, so return")
        return
    }
    console.log("FUNC saveFile()=[",filename,"]")
    goAddFile(filename, editor.getValue())
    if (filename.endsWith('README.md')){
        console.log("saveFile() is a README.md, so showReadme()")
        runReadme(filename)
    }
}
/*
function showReadme(){
    console.log("FUNC showReadme()")
    document.querySelector("#readme").style.display = 'block';
    document.querySelector("#files").style.display = 'none';
}
*/
function showFiles(){
    console.log("FUNC showFiles()")
    
    //document.querySelector("#modal-container").style.display = 'none'; //close AI modal
    //document.querySelector("#modal-button").style.visibility = 'hidden';
    document.querySelector("#modal-button").value = 'Help';
    document.querySelector("#modal-answer").innerHTML = '';
    
    document.querySelector("#readme").style.display = 'none';
    document.querySelector("#files").style.display = 'block';
    showNavigation()

    if (window.self == window.top){
        console.log("openInEditor: we are not in an iframe, so set focus to the editor3")
        //only set focus if we are not in an iframe
     
        if(document.getElementById('fileDirs').getElementsByTagName('button').length>buttonFocusIndex){
            document.getElementById('fileDirs').getElementsByTagName('button')[buttonFocusIndex].focus() 
        }else{
            //alert("showFiles() focusIndex="+buttonFocusIndex+" is out of range")
            document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
        }
    }else{
        console.log("openInEditor: we are in an iframe, so do not set focus to the editor3")
    }

}

//not used yet
/*
function checkLogin(){
    console.log("FUNC checkLogin()")
    // Read all cookies as an array of strings
    var cookies = document.cookie.split(';');

    // Iterate over the cookies
    for (var i = 0; i < cookies.length; i++) {
        // Trim leading whitespace from the cookie string
        var cookie = cookies[i].trim();
        console.log("i=",i)
        console.log("cookies[i]=",cookies[i])
        console.log("cookies=",cookie)
        // Check if the cookie starts with "user="
        if (cookie.startsWith('user=')) {
            // Parse the cookie string as a JSON object
            var user = JSON.parse(cookie.substring(5));

            // Log the "login" value to the console
            console.log(user.login);

            // Break out of the loop
            break;
        }
    }
}
*/

/*
function hideOutput(){
    console.log("FUNC hideOutput()")
    document.querySelector('#outputWindow').style.display = 'none';
}
*/
/*
function togglePin(){
    console.log("FUNC togglePin()")
    document.querySelector('#pinWindow').style.display = 'block';
    console.log("togglePin()")
}
*/
//pass in the current full directory path, get back a list of full path directories/files
//var pwd = "/" //This is the current path that defaults to root directory at page load time
var currentPath="/" //hacky- set a default value or else trimPath and uploads/downloads will not work at first

//replace leading and trailing slashes
function trimSlashes(filepath){
    return filepath.replace(/^\/|\/$/g, "")
}
// home/src/github.com/dougwatson/ytd/main.go, 
//pathOpen should only get called when a file or path is clicked on in the file navigation
//takes a full path to a file or directory
//from, will have 3 options, navbar, fileNav, editor. this is used to determine where the focus should go after the path is opened (readme, )
//For README.md files- if openRightSide is true, it will open main.go in the editor
function pathOpen(filepath,focusName,openRightSide){
    console.log("FUNC pathOpen(",filepath,",",focusName,",",openRightSide,")")
    if (arguments.length<3){
        openRightSide=true
    }
    document.querySelector("#modal-container").style.display = 'none'; //close AI modal
    //document.querySelector("#modal-button").style.visibility = 'hidden';
    document.querySelector("#modal-button").value = 'Help';
    document.querySelector("#modal-answer").innerHTML = '';

    document.querySelector("#readmeContent").innerHTML = "";
    arr = filepath.split("/")
    //console.log("____________________________________________")
    //console.log("____________________________________________")
    //console.log("arr.length=",arr.length,"filepath=",filepath,"arr=",arr)
//    if (arr.length<7){
//        console.log("reset menuContent")
//        document.querySelector("#menuContent").innerHTML = "";//only remove the menu if we are not in a github repo    
//    }
    filepath=trimSlashes(filepath) //remove any leading and trailing slashes
    currentPath=trimSlashes(currentPath) //remove any leading and trailing slashes

    //console.log("FUNC pathOpen",filepath,"focusName=",focusName," currentPath=",currentPath)
    
    /*
    if (filepath.startsWith(currentPath) || currentPath.startsWith(filepath)){
        console.log("$$$$$$$$$$$$$$$$$$$$$$$ fully qualified filepath $$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$")
        console.log("pathOpen: filepath=",filepath,"currentPath=",currentPath)
        
    }else{
        console.log("new currentPath+filepath",currentPath+"/"+filepath)
   }
  */
    //console.log("FUNC pathOpen",filepath,",",focusName)
    //console.log("FUNC pathOpen filepath="+filepath)
    filearr=goLs(filepath)
    fileList=Object.keys(filearr)
  
    if (goIsdir(filepath)){
        console.log("It's a dir, path=",filepath)
        //console.log("start makeFileNavigation, currentPath=",currentPath)
        makeFileNavigation(filepath,focusName) //passthrough from pathOpen argument
        //console.log("done makeFileNavigation, currentPath=",currentPath)
        //console.log("openInEditor: fileList.length=",fileList.length,"fileList=",fileList)
 
        for (i=0;i<fileList.length;i++){
            if (fileList[i]=="README.md"){
                runReadme(filepath+"/README.md")
                openFileName=document.querySelector("#fileName").title                    
                if (openFileName.length==0){
                    //console.log("openInEditor: YYY look for "+filepath+"/start.js")
                    if (fileList.indexOf('start.js') > -1){
                        //found start.js
                        //console.log("openInEditor: start.js file found in path=",filepath)
                        openInEditor(filepath+"/start.js") //this is the default file to open if there is not a start.js file                            
                        }else{                
                            //console.log("openInEditor: start.js file not found in path=",filepath)
                            openInEditor(filepath+"/main.go") //this is the default file to open if there is not a start.js file
                    }        
                }
                break
            }
        }
        

    }else{
        console.log("it's a file (not a directory)")
        path=filepath.substring(0,filepath.lastIndexOf('/')+1) //cuts off the filename
        if (path==""){
            path=filepath
        }
        arr = filepath.split("/")
        filename=arr[arr.length-1]
        if (filename == 'README.md'){
            makeFileNavigation(path,focusName,false) //passthrough from pathOpen argument
            runReadme(filepath)
            //if (openRightSide){
            openFileName=document.querySelector("#fileName").title
            if (openFileName.length==0){
        
                //console.log("openInEditor2: myMap=",myMap)
                if (fileList.indexOf('start.js') > -1){
                
                    //console.log("openInEditor2: start.js file found in path=",path)
                    openInEditor(filepath+"start.js") //this is the default file to open if there is not a start.js file                            
                }else{               
                    //console.log("openInEditor2: start.js file not found in path=",path)

                    openInEditor(path+"main.go") //this is the default file to open if there is not a start.js file                   
               
                }
            }
            
        }else{
            //console.log("some other file (but not a README.md) XXXXXXXXXXXX filepath=",filepath)
            makeFileNavigation(path,focusName,false) //passthrough from pathOpen argument
            openInEditor(filepath)
        }   
    }
}
let scrollPosFromBottom = 0;
let lastScrollTop = 0;
function captureScrollPosition() {
  const div = document.querySelector('#readmeContent');
  lastScrollTop=div.scrollTop;
  scrollPosFromBottom = div.scrollHeight - (div.scrollTop + div.clientHeight);
  console.log('Captured scroll position from bottom:', scrollPosFromBottom);
}

function restoreScrollPosition() {
  const div = document.querySelector('#readmeContent');
  if(lastScrollTop==0){
    return; //don't restore if we are at the top
  }
  div.scrollTop = div.scrollHeight - div.clientHeight - scrollPosFromBottom;
  console.log('Restored scroll position from bottom:', scrollPosFromBottom);
}
function scrollToSection(id,event) {
    if(event){
        event.preventDefault();
    }
    const element = document.getElementById(id);
    const scrollContainer = document.getElementById('readmeContent');
    //const scrollContainer = document.getElementById('menu');
  
    if (element && scrollContainer) {
      const elementPosition = element.getBoundingClientRect().top;
      const containerPosition = scrollContainer.getBoundingClientRect().top;
      //const scrollOffset = elementPosition - containerPosition -40; //-20 so we can still see the prior question
      const scrollOffset = elementPosition - containerPosition; 
        element.style.textDecorationLine = "underline";
      scrollContainer.scrollBy({ top: scrollOffset, behavior: 'instant' });
    }
  
    return false;
}
//import markdownItHtml from 'markdown-it-html';
//process the markdown file and display it in the readme window
//must include README.md in the filepath
function runReadme(filepath){
    console.log("md.options.html=",md.options.html)
    strData=goRead(filepath)
    
    var result = md.render(strData) //(editor.getValue())            
    //rewrite relative links to add the current path in the file tree
    //console.log("README.md result=",result)
    justPath=filepath.replace(/\/README.md$/, '') //also could have used getPath(filepath)
    //result = result.replace(/```mermaid([\s\S]*?)```/g, (match, innerContent) => {
    //    return '<div id="chart" class="mermaid">' + innerContent + '</div>';
    //});
    console.log("RESULT=[",result,"]")
    //result=result.replace(/```mermaid/g,'<div class="mermaid">') //replace the mermaid code block with a div
    result=result.replace(/<a .*gocoder.png.*>/,'') //remove the gocoder image of this same window to prevent inception lol
    result=result.replace(/<a .*https:..go.dev.*>/,'') //remove the go.dev link, it should only be in the readme
    result=result.replace(/">[0-9]+. /g,'') //cleanup the file names that start with a number like '24. Swap Nodes in Pairs'
    result=result.replace(/\/.*\.go"/g,'/"') //remove the go source file from the link so we point just the the folder 
    result=result.replace(/<a href="/g,'<a onclick=event.preventDefault();pathOpen(justPath+this.href.replace(this.origin,\'\').replace(/ipfs/,\'\').replace(\'//\',\'\'),\'\',false) href="') //rewrite relative links to full path
    document.querySelector("#files").style.display = 'none';
    document.querySelector("#readme").style.display = 'block';
    
    backButton=""
    //if logged in with pro account, show the edit and file folder buttons
    //if (checkPro()){
        console.log("showing pro buttons")
        document.querySelector("#settings-btn").style.display = 'block';
        //backButton=`<div style="white-space: nowrap;"><b id="backButton" class="grayscale" onclick=showFiles()>📁</b><b onclick="nextOpen()">▶</b></div>`
    
         backButton=`<div style="white-space: nowrap;"><a href="#" id="readmeButton" class="grayscale" onclick="return scrollToSection('menuButton',event)" style="outline: none;text-decoration:none">📁</a><b id="prevButton" title="prev lesson" style="color:gray" onclick="prevOpen()">◀</b><b id="nextButton" title="next lesson" style="color:gray" onclick="nextOpen()">▶</b></div>`
        
        //}else{
    //    console.log("not showing pro buttons")
    //}
    
    document.querySelector("#readmeContent").innerHTML = backButton+result +`<hr><a href="#" id='menuButton' onclick="return scrollToSection('readmeButton',event)" style="outline: none;text-decoration:none">📖</a>`+menuResult
   
    // Select all elements with the target class
    const elementsWithClass = document.querySelectorAll('.language-mermaid, #readmeContent div.mermaid');
    // Loop over the elements and perform an action for each one
    elementsWithClass.forEach(element => {
    // Your action or operation on each element, for example:
    console.log("element=",element);
    renderChart(element) //render the mermaid markdown chart if there is one in the readme. ID must be 'chart'
    });
   
    document.querySelector("#output").innerHTML=""

    arr = filepath.split("/")
    if (arr.length>3){
        /*
        Here, directoryPath.split("/") splits the string into an array of substrings based on the "/" separator.
        slice(0, -3) extracts all elements of the array except for the last two elements plus the filename.
        Finally, .join("/") joins the elements of the array back into a single string using "/" as the separator. 
        The resulting string will be the original directory path with the last two folders removed.
        */
       // home/src/github.com/username/reponame
        trimmedPath = arr[0]+"/"+arr[1]+"/"+arr[2]+"/"+arr[3]+"/"+arr[4] //if MENU.md exists, look for it in the root repo path 
        menu=goRead(trimmedPath+"/MENU.md") //read the file from the go side (so we can get the completion checkmarks
        if (menu!=""){
            //console.log("------------------------------------------------------------------------------")
            //console.log("menu=",menu)
            var menuResult = md.render(menu) //(editor.getValue())            
            //document.querySelector("#menuContent").innerHTML = result
            const targetElement = document.getElementById('menuButton');
            if (targetElement) {
                targetElement.insertAdjacentHTML('afterend', menuResult);
            }
        }else{
            console.log("------------------------------- NOTHING -----------------------------------------")
        }
    }
    
    goDom(filepath) //update the dom with data from the go side (like completion checkmarks and the TOC)
   
    var xx=findLastCheckmark() // need to process the checkmarks after the menu is rendered
    console.log("lastCheck after pathOpen rendered the menu",xx)
   // resizeOutputHeight()
   hideNextLink() //don't show the next link until the user runs the program with the correct answer
    
   const e = document.getElementById(justPath)
   console.log("eeeeeeee=",justPath)

   if(e){
    console.log("eee found the element")
    e.style.fontWeight="bold";
   }
}
var backFile=""
function toggleEditor(file){
    if (file.startsWith("/")){
        file=file.substring(1) //remove the leading slash
    }
    if (file==document.querySelector("#fileName").title && backFile!=""){
        console.log("toggleEditor: backFile=",backFile)
        openInEditor(backFile)
    }else{
        console.log("toggleEditor: file=",file)
        backFile=document.querySelector("#fileName").title
        console.log("backFile=",backFile)
        openInEditor(file)
    }
}
//should be a file, not just the path
function openInEditor(filepath){
    filepath=trimSlashes(filepath) //always remove leading and trailing slashes
    if (goIsdir(filepath)){
        //console.log("openInEditor: filepath is a directory, not a file so open the README.md and the first .go file")
        runReadme(filepath+"/README.md")
        myMap=goLs(filepath) //returns a map[string]interface{} of full-path filenames for all the files in the path
        fileList=Object.keys(myMap)
        //console.log("openInEditor: fileList.length=",fileList.length,"fileList=",fileList)
        for (i=0;i<fileList.length;i++){
            //console.log("openInEditor: fileList[",i,"]=",fileList[i])
            if (fileList[i].endsWith(".go")){
                //console.log("openInEditor: found a .go file, opening it")
                openInEditor(filepath+"/"+fileList[i])
                return
            }
        }
    }else{
        console.log("openInEditor: filepath is a file, not a directory")
        document.querySelector("#openFile").innerHTML = filepath;
        editor.setValue(goRead(filepath))
        if (window.self == window.top){
            console.log("openInEditor: we are not in an iframe, so set focus to the editor")
            editor.display.input.focus() //only set focus if we are not in an iframe
        }else{
            console.log("openInEditor: we are in an iframe, so do not set focus to the editor")
        }
        document.getElementById("fileName").setAttribute("title", filepath)
        newFileName=filepath.substring(filepath.lastIndexOf('/')+1,filepath.length) //just the end of the path 
        document.getElementById("fileName").innerHTML=newFileName
    }
}
function getBackPath(path){
    console.log("FUNC getBackPath(",path,")")
    path=trimSlashes(path)
    if (path=="home"){
        return "home"
    }
    lastSlash =  path.lastIndexOf('/') //second to last slash
    backPath=path.substring(0,lastSlash)
    return backPath
}

//the width argument is optional, it sets the position of the divider bar
function showNavigation(width){
    console.log("FUNC showNavigation(",width,")")
    if (width==0 || width==undefined){
        width=600  //default width for the file tree (left column)
    }
    wStr=document.getElementById("separator").style.left
    if (wStr==undefined || wStr==''){
        wStr="0px"
    }
    w=parseInt(wStr) //get the number part out from "0px"
    console.log("w=",w)
    if (w<100){
        console.log("showNavigation width=",document.getElementById("separator").style.left)
        document.getElementById("separator").style.left = width+"px"; //open the file tree wide enough to show the output
        document.getElementById("first").style.width = width+"px"; //open the file tree
    }
}

function getPath(fileName){
    return fileName.substring(0,fileName.lastIndexOf('/')) //strip the filename off (without the trailing slash)
}
//this creates the top path breadcrumb navigation and also the left side file and folder list
//focusName is the name of the file or folder we last visited, path is where we want to go in the horizontal navigation/filelist
//at the end we set the currentPath to match the path at the top navigation
function makeFileNavigation(path,focusName){
    //console.log("XX makeFileNavigation(",path,",",focusName,")")
    fileName=document.querySelector('#fileName').getAttribute('title')
    
    var fileNamePath=fileName //first assume the path is a directory, so we don't need to strip the filename off
    if (!goIsdir(path)){
        console.log("makeFileNavigation is a file")
        //fileNamePath=fileName.substring(0,fileName.lastIndexOf('/')) //strip the filename off (without the trailing slash)
        getPath(fileName)
    }
    trimCurrentPath=trimSlashes(currentPath)
    //console.log("makeFileNavigation does fileNamePath=",fileNamePath," == path=",trimCurrentPath,"? focusName=",focusName)
    if (fileName.length>0 && fileNamePath!=trimCurrentPath){
      //console.log("clear the file editor since we are changing directories") 
        document.querySelector('#fileName').setAttribute('title','')
        document.querySelector('#fileName').innerHTML=""
        editor.setValue("")
      }  
    path=trimSlashes(path) //remove leading and trailing slashes
    //console.log("FUNC about to call goLs",path)
    //console.log("----------------path=",path,"----------------------")
    var myMap=goLs(path) //returns a map[string]interface{} of full-path filenames for all the files in the path
    var fileList=Object.keys(myMap)
    //console.log("////////////////////////////////////////")
    console.log("//////THE LOST WORLD///////////////////")
    if (fileList.length === 0 && !goIsdir(path)){
        //something went wrong, this is an invalid path
        console.log("invalid path. myMap.length=",fileList.length)
        return
    }
    var newFileDir
    var fileDirList = ""
    $('#fileDirs').empty()
    //console.log(".............1")
    backPath=getBackPath(path)
    //console.log(".............2")

    //console.log("path1="+path+" backPath="+backPath+" fileList.length="+fileList.length)
	const fileMap = {}
    foundGoProgram=false
    //console.log("PATH=",path)
    buttonCounter=0
    //console.log("myMap=",myMap)
    //console.log("fileList=",fileList)
    //console.log("fileList.length=",fileList.length)
    pathArr=path.split("/") 
    buttonCounter=0
    
    //make top bar
    var htmlStr=""
    var thisPath="/"
    for (i = 0; i < pathArr.length; i++) {
        thisPath+=pathArr[i]+"/"
        trimmed=pathArr[i]
        end=pathArr[i].indexOf("@")
        if (end>0){
            trimmed=pathArr[i].substring(0,end) //truncate anything past the @ character
        }
        trimmed = pathArr[i].replace(/_\d+_/g, "")

        //build the top horizontal file path
        //console.log("build the top horizontal file path thisPath=",thisPath)
        htmlStr+="/<b class='topRow afile' title="+pathArr[i]+" onclick=showFiles();pathOpen('"+thisPath+"','',true)>"+trimmed+"</b>"
        
    }
    currentPath=thisPath
    if (htmlStr==""){
        htmlStr="<b class='topRow' title='/' onclick=showNavigation();pathOpen('/','',true)>/</b>"
        
    }
    $('#fileNavigation').html(htmlStr) //put the new fileNavigation in the html
    //end make top bar

    fileName=document.getElementById('fileName').getAttribute('title')
    //console.log("fileName=",fileName)
    //make side bar
    console.log("make side bar fileList=",fileList)
    fileList=fileList.sort()
    for (var i=0;i<fileList.length; i++){
       thisFileDir=fileList[i]
        if (thisFileDir!="/"){
                //console.log("fileName=",fileName," path/fileName=",path+"/"+fileName,"thisFileDir=",thisFileDir,"buttonCounter=",buttonCounter)
                    if (focusName==thisFileDir){
                        buttonFocusIndex=buttonCounter //save the index of the file that is currently open because we will come back and focus on it later
                    }
                    //don't just show an empty slash directory at the top
                    $('#fileDirs').append("<button class='leftColumn' style='cursor: pointer;' onclick=pathOpen('"+path+"/"+thisFileDir+"','',false)>"+thisFileDir+"</button><br\>")                
            buttonCounter++
        }
        if (focusName=="main.go" && fileList[0]=="README.md"){
            //if we are opening a go program, and there is a README.md file, then we want to open the README.md file instead
            buttonFocusIndex=0 //the first item in the list should usually be README.md is that file is present
        }
       // console.log("path=",path," thisFileDir=",thisFileDir, "buttonCounter=",buttonCounter)      
    }
    //add a new file button at the bottom of the file list
    $('#fileDirs').append("<span id='buttonContainer' style='display: inline-block'><button class='leftColumn' style='cursor: pointer;' title='create new file' onclick=openTextInput('"+path+"')>+</button></span><br\>")                
     
    

    
    if(document.getElementById('fileDirs').getElementsByTagName('button').length>buttonFocusIndex){

        if (window.self == window.top){
            //console.log("openInEditor: we are not in an iframe, so set focus to the editor1")
            //only set focus if we are not in an iframe
            document.getElementById('fileDirs').getElementsByTagName('button')[buttonFocusIndex].focus()
        }else{
            //console.log("openInEditor: we are in an iframe, so do not set focus to the editor1")
        }

        
       //console.log("FUNC After makeFileNavigation focusIndex=",buttonFocusIndex)
       //console.log("FUNC path=",path)
    }  else{
        //alert("B focusIndex="+buttonFocusIndex+" is out of range")
        if (window.self == window.top){
            //console.log("openInEditor: we are not in an iframe, so set focus to the editor2")
            //only set focus if we are not in an iframe
            document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
        }else{
            console.log("openInEditor: we are in an iframe, so do not set focus to the editor2")
        }
    }
    //console.log("done nav path=",path)
    //console.log("done nav currentPath=",currentPath)
}

function openTextInput(path) {
    // Create a new text input element
    var input = document.createElement("input");
    input.type = "text";
    
    // Set the input's placeholder text and styles
    input.placeholder = "Enter a filename";
    input.style.marginLeft = "10px";
    
    // Add an event listener to the input to save the value on Enter
    input.addEventListener("keydown", function(event) {
      if (event.keyCode === 13) {
        // Save the input's value to a variable or call a function to handle it
        var filename = input.value;
        //console.log("path=",path,"filename=",filename);
        
        // Remove the input from the page
        input.parentNode.removeChild(input);
        pathOpen(path+'/'+filename,'',false) //may need to change this back to true for better arrow key flow
      }
    });
    
    // Insert the input after the button
    //var button = document.querySelector(".leftColumn");
    //button.parentNode.insertBefore(input, button.nextSibling);
      // Create the input and add it to the container
      //buttonContainer.removeChild(this.button);
    while (buttonContainer.firstChild) {
        buttonContainer.removeChild(buttonContainer.firstChild);
    }
    buttonContainer.appendChild(input);

    if (window.self == window.top){
        console.log("openInEditor: we are not in an iframe, so set focus to the editor3")
        //only set focus if we are not in an iframe
        input.focus();
    }else{
        console.log("openInEditor: we are in an iframe, so do not set focus to the editor3")
    }

}

function highlight(selector) {
    var speed = 200;
        setTimeout(function() {
            document.querySelector(selector).classList.add("highlight");
            setTimeout(function() {
                document.querySelector(selector).classList.remove("highlight");
                setTimeout(function() {
                    document.querySelector(selector).classList.add("highlight");
                    setTimeout(function() {
                        document.querySelector(selector).classList.remove("highlight");
                      }, speed);
                  }, speed);
              }, speed);
          }, speed);
}

function highlightAndClick(selector) {
    highlight(selector);
    setTimeout(function() {
        $(selector)[0].click()
    }, 1000);
}

function click(selector) {
    $(selector)[0].click();
}
function highlightCodeMirrorRow(editor, rowNumber, color) {
    let lineHandle = editor.getLineHandle(rowNumber);
    editor.addLineClass(lineHandle, 'wrap', color); //red bug line, grey debug line, class defined in index.html
    editor.setCursor({ line: rowNumber, ch: 0 });
}
/*
let timer;
editor.on("change", function(cm, change) {
clearTimeout(timer);

let line = cm.getLine(change.from.line);
if (!line.startsWith("//")) return;

timer = setTimeout(function() {
    let comment = line.slice(2).trim();
    if (comment.length === 0) return;

    let newLine = "// Inserted text: " + comment;
    cm.replaceRange(newLine + "\n", { line: change.from.line + 1, ch: 0 });
}, 2000);
});
*/

/*
<a onclick="window.top.scrollToPlan()">signup to continue</a><br>
<a onClick="console.log(window.top.pb)">pb</a><br>
<a onClick="console.log(window.top.pb.authStore.isValid)">isValid</a><br>
<a onclick="console.log(window.top.pb.authStore.baseModel.plan)">plan</a><br></br>
*/