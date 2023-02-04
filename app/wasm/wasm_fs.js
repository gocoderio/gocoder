//Adds file system functionality
//include this after the misc/wasm/wasm_exec.js file
//to debug, remove the comments on ////console.log

//comment this out to use the default go fs (which is not working)
//need this to succesfully run Tests in wasm
//const constants = { O_WRONLY: 1 << 0, O_RDWR: 1 << 1, O_CREAT: 1 << 2, O_TRUNC: 1 << 3, O_APPEND: 1 << 4, O_EXCL: 1 << 5,};

//Don't use this, it is not working for Tests- must comment out to run tests
//const constants = { O_WRONLY: 1 , O_RDWR: 2, O_CREAT: 4, O_TRUNC: 8, O_APPEND: 16, O_EXCL: 32,};


const encoder = new TextEncoder('utf-8'); //dupes, but needed
const decoder = new TextDecoder('utf-8'); //
var filesystem = {};
var backPath
let workingDirectory = '/';
let absPath = (path) => {
    if (path[0] == '/') {
        return path;
    }
    return workingDirectory + path.replace(/^\.\//, '');
};

var buttonFocusIndex = 0 //used to keep track of which button is focused in the file menu
    
/*
global.readFromGoFilesystem = (path) => filesystem[absPath(path)];

global.writeToGoFilesystem = (path, content) => {
    if (typeof content === 'string') {
        filesystem[absPath(path)] = encoder.encode(content);
    } else {
        filesystem[absPath(path)] = content;
    }
};
*/
//global.goStdout = (buf) => {};
//global.goStderr = (buf) => {};
//const openFiles = new Map();
//let nextFd = 1000;
/*
function saveFilesystem(){
    var mykeys = Object.keys(filesystem);
    var arr=[]
    mykeys.forEach(key=>{
    arr.push(key + '|' + decoder.decode(filesystem[key]))
    });
    localStorage.setItem('filesystem', arr.join('\r\r')); //may need to add search of input to make sure this delimiter DNE
}
function restoreFilesystem(){
    //console.log("restoreFilesystem")
    var arr = localStorage.getItem('filesystem');
    if(arr){
        arr = arr.split('\n');
        arr.forEach(item=>{
            var parts = item.split('\r\r/');
            filesystem[parts[0]] = encoder.encode(parts[1]);
        }
        );
    }
}
*/
/*
function mkdir(path){
    goMkdir(path)
    //console.log("mkdir path="+path)
    if (path[path.length-1]!='/'){
        path=path+'/'
        console.log("mkdir added / to path=",path)
    }
    filesystem[path] = new Uint8Array(0);

    makeFileNavigation(getBackPath(path))
}
*/
function videoPlayer(url){
    showReadme()
    var videoPlayer = document.getElementById("videoPlayer");
    videoPlayer.setAttribute("src", url);    
   // var videoContainer = document.getElementById("readme");
/*
    var video = document.createElement("video");
video.setAttribute("autoplay", true);

var source = document.createElement("source");
source.setAttribute("src", url);
//source.setAttribute("type", "audio/mpeg");

video.appendChild(source);
videoContainer.appendChild(video);
*/
}


function ls(path){
    console.log("FUNC ls(",path,")")
    arr=goLs(path)
    console.log("count=",arr.length)
    return arr
}

/*
//optional second argument if you want to write to the file
function cat(fileName){
    console.log("FUNC cat(",fileName,")")
    //console.log(decoder.decode(filesystem[fileName]))
    console.log(decoder.decode(goRead(fileName)))        
}
function cat(fileName, str){
    console.log("FUNC cat(",fileName,",",str,")")
	//fileName '/main.go'
    if (str===undefined){
    	//console.log(decoder.decode(filesystem[fileName]))
        console.log(decoder.decode(goRead(fileName)))
    }else{
        //filesystem[fileName] = encoder.encode(str);
        goAddFile(fileName,str)
    }
}
*/
function saveFile(){
    //becareful about starting recursive loop here, 
    //this gets called by pathOpen

    var filename=document.getElementById('fileName').getAttribute('title')
    console.log("FUNC saveFile(), filename=",filename,"typeof(filename)=",typeof(filename),"filename.length=",filename.length)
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
    //writeToGoFilesystem(document.getElementById('fileName').getAttribute('title'), editor.getValue());
}
//decoder.decode(stringToBytes(bytesToString(filesystem['/home/chinese.go'])))
//
//'package main\n\nimport "fmt"\n\nfunc main() {\n    for i, ch := range "日本語" {\n        fmt.Printf("%#U starts at byte position %d\\n", ch, i)\n    }\n}\n'
/*
var stringToBytes = function(str)
{
	//var str = JSON.stringify(json, null, 0);
	var ret = new Uint8Array(str.length);
	for (var i = 0; i < str.length; i++) {
		ret[i] = str.charCodeAt(i);
	}
	return ret
}
*/
function stringToBytes(str){
    console.log("FUNC stringToBytes(",str,")")
    var enc = new TextEncoder(); // always utf-8
    return enc.encode(str)

/*
    //suggested by https://stackoverflow.com/questions/17191945/conversion-between-utf-8-arraybuffer-and-string 
var str = JSON.stringify(json, null, 0);
    var ret = new Uint8Array(str.length);
    for (var i = 0; i < str.length; i++) {
        ret[i] = str.charCodeAt(i);
    }
    return ret
*/
}
var bytesToString = function(bytes)
{
	var str = "";
	for (var i = 0; i < bytes.length; i++) {
		str += String.fromCharCode(bytes[i]);
        	}
	return str
}
function showReadme(){
    console.log("FUNC showReadme()")
    document.querySelector("#readme").style.display = 'block';
    document.querySelector("#files").style.display = 'none';
}
function showFiles(){
    console.log("FUNC showFiles()")
    //document.querySelector("#readme").style.display = 'none';
    document.querySelector("#files").style.display = 'block';
    showNavigation()
    //set focus to the file navigation button
    if(document.getElementById('fileDirs').getElementsByTagName('button').length>buttonFocusIndex){
        document.getElementById('fileDirs').getElementsByTagName('button')[buttonFocusIndex].focus() 
    }else{
        //alert("showFiles() focusIndex="+buttonFocusIndex+" is out of range")
        document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
    }
}
function hideOutput(){
    console.log("FUNC hideOutput()")
    document.querySelector('#outputWindow').style.display = 'none';
}
function hideReadme(){
    console.log("FUNC hideReadme()")
    document.querySelector('#readme').style.display = 'none';
}
function togglePin(){
    console.log("FUNC togglePin()")
    document.querySelector('#pinWindow').style.display = 'block';
    console.log("togglePin()")
}
/*
//would be good to remove this and use pathOpen instead
function gotoReadme(){
    console.log("FUNC gotoReadme()")

    console.log("AFTER GOGETTER ","/home/"+location.hash.slice(1))
        arr=ls("/home/"+location.hash.slice(1))
        for (let i = 0; i < arr.length; i++) {
          if(arr[i].endsWith("/README.md")){
            priorDir=arr[i].substring(0,arr[i].lastIndexOf("/")+1)
            pathOpen(arr[i],'')//Open the README
            console.log("FOUND README!!! priorDir=",priorDir,"pathOpen=",arr[i])
            
            localDirFiles=ls(priorDir)
            for (let j = 0; j < arr.length; j++) {
                if(localDirFiles[j].endsWith(".go")){              
                    pathOpen(localDirFiles[j],'')//try to open the first go program in the folder with the README
                    console.log("FOUND .go!!! localDirFiles=",localDirFiles[j])  
                    pathOpen(localDirFiles[j],'')      
                    break
                }
            }
            break
          }
        }
        console.log("Done searching for README")
}
*/

//pass in the current full directory path, get back a list of full path directories/files
//var pwd = "/" //This is the current path that defaults to root directory at page load time
var currentPath="/" //hacky- set a default value or else trimPath and uploads/downloads will not work at first

//replace leading and trailing slashes
function trimSlashes(filepath){
    console.log("FUNC BEFORE trimSlashes(",filepath,")")
    filepath=filepath.replace(/^\/|\/$/g, "")
    console.log("FUNC AFTER trimSlashes(",filepath,")")
    
    //filepath.replace(/^x+|x+$/g, "");
    //console.log("filepath=",filepath)
    return filepath
}
// home/src/github.com/dougwatson/ytd/main.go, 
//pathOpen should only get called when a file or path is clicked on in the file navigation
//takes a full path to a file or directory
//from, will have 3 options, navbar, fileNav, editor. this is used to determine where the focus should go after the path is opened (readme, )
function pathOpen(filepath,focusName){
    document.querySelector("#readmeContent").innerHTML = "";
    arr = filepath.split("/")
    console.log("____________________________________________")
    console.log("____________________________________________")
    console.log("arr.length=",arr.length,"filepath=",filepath,"arr=",arr)
    if (arr.length<7){
        console.log("reset menuContent")
        document.querySelector("#menuContent").innerHTML = "";//only remove the menu if we are not in a github repo    
    }
    //document.querySelector("#menuContent").innerHTML = "";
    filepath=trimSlashes(filepath) //remove any leading and trailing slashes
    currentPath=trimSlashes(currentPath) //remove any leading and trailing slashes

    console.log("FUNC pathOpen",filepath,"focusName=",focusName," currentPath=",currentPath)
    
    if (filepath.startsWith(currentPath) || currentPath.startsWith(filepath)){
        console.log("$$$$$$$$$$$$$$$$$$$$$$$ fully qualified filepath $$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$$")
        console.log("pathOpen: filepath=",filepath,"currentPath=",currentPath)
        
    }else{
        // filepath=currentPath+filepath
        console.log("@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@")
        console.log("new currentPath+filepath",currentPath+"/"+filepath)

        //filepath=currentPath+"/"+filepath //relative paths only work when going right, deeper into the filetree
    }

    
    console.log("FUNC pathOpen",filepath,",",focusName)
    //saveFile() //save the current file open in the editor before opening a new one
   
    console.log("FUNC pathOpen filepath="+filepath)
    if (goIsdir(filepath)){
        console.log("It's a dir, path=",filepath)
        console.log("start makeFileNavigation, currentPath=",currentPath)
        makeFileNavigation(filepath,focusName) //passthrough from pathOpen argument
        console.log("done makeFileNavigation, currentPath=",currentPath)
        arr=goLs(filepath)
        fileList=Object.keys(arr)
        console.log("openInEditor: fileList.length=",fileList.length,"fileList=",fileList)

        

        
        for (i=0;i<fileList.length;i++){
            if (fileList[i]=="README.md"){
                    console.log("openInEditor: found README.md filepath=",filepath,"fileList[i]=",fileList[i])
                    runReadme(filepath+"/README.md")
                    openInEditor(filepath+"/main.go")

                console.log("openInEditor: fileList[i]=",fileList[i])
//                openInEditor(filepath+"/"+fileList[i])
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
            makeFileNavigation(path,focusName) //passthrough from pathOpen argument
            runReadme(filepath)
            openInEditor(path+"main.go")
        }else{
            console.log("some other file (but not a README.md) XXXXXXXXXXXX filepath=",filepath)
            makeFileNavigation(path,focusName) //passthrough from pathOpen argument
            openInEditor(filepath)
        }   
    }
}


//import markdownItHtml from 'markdown-it-html';
//process the markdown file and display it in the readme window
//must include README.md in the filepath
function runReadme(filepath){    
    //var result = md.render(decoder.decode(filesystem[filepath])) //(editor.getValue())
    console.log("md.options.html=",md.options.html)
    //parse filepath

    strData=goRead(filepath)
    
    var result = md.render(strData) //(editor.getValue())            
    //rewrite relative links to add the current path in the file tree
    console.log("README.md result=",result)
    justPath=filepath.replace(/\/README.md$/, '')
    result=result.replace(/">[0-9]+. /g,'') //cleanup the file names that start with a number like '24. Swap Nodes in Pairs'
    result=result.replace(/\/.*\.go"/g,'/"') //remove the go source file from the link so we point just the the folder 
    result=result.replace(/<a href="/g,'<a onclick=event.preventDefault();pathOpen(justPath+this.href.replace(this.origin,\'\').replace(/ipfs/,\'\').replace(\'//\',\'\'),\'\') href="') //rewrite relative links to full path
    document.querySelector("#files").style.display = 'none';
    document.querySelector("#readme").style.display = 'block';
    backButton=`<div style="white-space: nowrap; margin-bottom:8px;"><button id="backButton" class="grayscale" onclick=showFiles()>📁</button><button id="ipfsPin" title="edit readme" class="grayscale" onclick="openInEditor(currentPath+'README.md')">✍️</button></div>`
    document.querySelector("#readmeContent").innerHTML = backButton+result
    //console.log("INSIDE README.md results=",result)
    document.querySelector("#output").innerHTML=""
    
    console.log("runReadme filename=",filepath)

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
            console.log("------------------------------------------------------------------------------")
            console.log("menu=",menu)
            var result = md.render(menu) //(editor.getValue())            
            document.querySelector("#menuContent").innerHTML = result
        }else{
            console.log("------------------------------- NOTHING -----------------------------------------")
        }
    }
    
    goDom() //update the dom with data from the go side (like completion checkmarks and the TOC)
    //editor.display.input.focus()
    //document.getElementById("backButton").focus()
    //document.activeElement.className=="leftColumn"
    
}
//should be a file, not just the path
function openInEditor(filepath){
    filepath=trimSlashes(filepath) //always remove leading and trailing slashes
    if (goIsdir(filepath)){
        console.log("openInEditor: filepath is a directory, not a file so open the README.md and the first .go file")
        //openInEditor(filepath+"/README.md")
        runReadme(filepath+"/README.md")
        myMap=goLs(filepath) //returns a map[string]interface{} of full-path filenames for all the files in the path
        fileList=Object.keys(myMap)
        console.log("openInEditor: fileList.length=",fileList.length,"fileList=",fileList)
        for (i=0;i<fileList.length;i++){
            console.log("openInEditor: fileList[",i,"]=",fileList[i])
            if (fileList[i].endsWith(".go")){
                console.log("openInEditor: found a .go file, opening it")
                openInEditor(filepath+"/"+fileList[i])
                return
            }
        }
    }else{
        console.log("openInEditor: filepath is a file, not a directory")
        //file=filepath+"/README.md"
        document.querySelector("#openFile").innerHTML = filepath;
        //$('#openFile').html(filepath)
        editor.setValue(goRead(filepath))
        editor.display.input.focus()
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
    //secondToLastSlash =  path.lastIndexOf('/', path.lastIndexOf('/')-1) //second to last slash
    lastSlash =  path.lastIndexOf('/') //second to last slash
    backPath=path.substring(0,lastSlash)
    return backPath
}
function toggleNavigation(){
    console.log("FUNC toggleNavigation()")

    if (document.getElementById("separator").style.left == "440px"){
        document.getElementById("separator").style.left = "0px"; //close the file tree
        document.getElementById("first").style.width = "0px"; //close the file tree
        //document.getElementById("runButton").focus()
        //editor.focus()
        console.log("focus")
        editor.display.input.focus()
    //    document.getElementById("code").autofocus=true
        console.log("toggleNavigation focus on code in second window true")
    }else{
        document.getElementById("separator").style.left = "440px"; //open the file tree
        document.getElementById("first").style.width = "440px"; //open the file tree
        //document.getElementById("first").focus()
        //document.getElementById("code").autofocus=false
        //document.getElementById("backButton").focus()
        document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
        console.log("toggleNavigation fos on first false")

    }
}
//the width argument is optional, it sets the position of the divider bar
function showNavigation(width){
    console.log("FUNC showNavigation()")
    if (width==0 || width==undefined){
        width=600
    }
        document.getElementById("separator").style.left = width+"px"; //open the file tree wide enough to show the output
        document.getElementById("first").style.width = width+"px"; //open the file tree
}

/*
function makeSideNavigation(path){
    var myMap=goLs(path) //returns a map[string]interface{}
    if (typeof map === "undefined"){
        console.log("filesystem is undefined")
        return
    }
}
*/
/*
function makeHideNavigation(path){
    console.log("FUNC makeFileNavigation(",path,")")
    //var mykeys = Object.keys(filesystem); //inefficient, but need to read all filenames to find files in pwd
    //var myKeys=Object.keys(goLs(path)) //returns a map[string]interface{} which is really map[string]string
    var myMap=goLs(path) //returns a map[string]interface{} which is really map[string]string
    console.log("myMap=",myMap)
    
    if (typeof map === "undefined"){
        console.log("makeFileNavigation filesystem map is undefined")
        return
    }
    console.log("HERE1")
    var newFileDir
    var fileDirList = ""
    $('#fileDirs').empty()
    
    backPath=getBackPath(path)
    console.log("path1="+path+" backPath="+backPath+"myMap.length="+myMap.length)
	const fileMap = {}
    foundGoProgram=false
    console.log("PATH=",path)
    buttonCounter=0
    //for (var i=0; i<myMap.length; i++){
    for (let [key, isdir] of  myMap.entries()) {
        var n = key.indexOf(path)
	    if (n==0){
            //console.log("N=0 key=",key,"path=",path)
            var next = path.lastIndexOf('/') //find last slash in input path
    	    var afterNext = key.indexOf('/',next+1) //find next folder or file in key
	        if (afterNext >= 0){
	    	    newFileDir = key.substr( 0,afterNext+1)
		        thisDir = key.substr( next,afterNext-next)
	        }else{
		        newFileDir = key
	            thisDir = key.substr( next)
            }
	        priorDir = key.substr( 0,next+1)
            if (fileMap[thisDir]===1){
		        //continue
	        }else if (thisDir.match(/\.git$|\.gitignore$|\.yml$|\.bash$|Makefile$|bak.README.md$/)){
                console.log("hide hidden file")
            }else{
		        fileMap[thisDir]=1
		            if (thisDir!="/"){
                        //don't just show an empty slash directory at the top
                        $('#fileDirs').append("<button class='leftColumn' style='cursor: pointer;' onclick=pathOpen('"+newFileDir+"','')>"+thisDir+"</button><br\>")
                    }
                buttonCounter++
            }
            //console.log("path=",path," thisDir=",thisDir," newFileDir=",newFileDir," priorDir=",priorDir, " key=",key,"buttonCounter=",buttonCounter)
            if (!foundGoProgram && thisDir.match(/.go$/)){
                foundGoProgram=true
                //editor.setValue(decoder.decode(filesystem[newFileDir]))
                editor.setValue(decoder.decode(goRead(newFileDir)))
                document.getElementById("fileName").setAttribute("title", newFileDir)
                newFileName=newFileDir.substring(newFileDir.lastIndexOf('/')+1,newFileDir.length) 
                document.getElementById("fileName").innerHTML=newFileName  
            }
	    
            arr = priorDir.split("/")
            var htmlStr=""
            var arrPath="/"
            for (i = 1; i < arr.length - 1; i++) {
                arrPath+=arr[i]+"/"
                trimmed=arr[i]
                end=arr[i].indexOf("@")
                if (end>0){
                    trimmed=arr[i].substring(0,end) //truncate anything past the @ character
                }
                //build the top horizontal file path
                
                htmlStr+="/<b class='topRow' title="+arr[i]+" onclick=showFiles();hideOutput();pathOpen('"+arrPath+"','')>"+trimmed+"</b>"
                
            }
            //pwd=arr[arr.length-2]
            if (htmlStr==""){
                htmlStr="<b class='topRow' title='/' onclick=showNavigation();hideOutput();pathOpen('/','')>/</b>"
               
            }
            $('#fileNavigation').html(htmlStr) //put the new fileNavigation in the html
        }
//    });
    }
    if(document.getElementById('fileDirs').getElementsByTagName('button').length>0){
        document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
    }
}
*/
/*
let stat = (path, callback) => {
    console.log("wasm_fs.js stat path=",path)
    //used
    var mykeys = Object.keys(filesystem);
    let mode = 0;
    if (path === '/') {
        mode |= 0x80000000;
    } else if (filesystem[path] === undefined) {
        const err = new Error('no such file');
        err.code = 'ENOENT';
        callback(err);
        return;
    }
    callback(null, {
	    mode,
	    dev: 0,
	    ino: 0,
	    nlink: 0,
	    uid: 0,
	    gid: 0,
	    rdev: 0,
	    size: filesystem[path] ? filesystem[path].length : 0,
	    blksize: 0,
	    blocks: 0,
	    atimeMs: 0,
	    mtimeMs: 0,
	    ctimeMs: 0,
	    isDirectory: () => !!(mode & 0x80000000),
    });
};
*/
/*
    global.process = {
        cwd() {
	    //console.log((Math.round((performance.now() - start)/100)/10)+' cwd ' + workingDirectory);
            return workingDirectory;
        },
    };
*/
//this creates the top path breadcrumb navigation and also the left side file and folder list
//focusName is the name of the file or folder we last visited, path is where we want to go in the horizontal navigation/filelist
//at the end we set the currentPath to match the path at the top navigation
function makeFileNavigation(path,focusName){
    console.log("1#############")
    console.log("2#############")
    console.log("3#############")
    console.log("XX makeFileNavigation(",path,",",focusName,")")
    fileName=document.querySelector('#fileName').getAttribute('title')
    
    var fileNamePath=fileName //first assume the path is a directory, so we don't need to strip the filename off
    if (!goIsdir(path)){
        console.log("makeFileNavigation is a file")
        fileNamePath=fileName.substring(0,fileName.lastIndexOf('/')) //strip the filename off (without the trailing slash)
    }
    console.log("hate javascript=5 filePathName=",fileNamePath)
    trimCurrentPath=trimSlashes(currentPath)
    console.log("hate javascript=10",)
    //currentPath=fileNamePath //set for global use

    console.log("makeFileNavigation does fileNamePath=",fileNamePath," == path=",trimCurrentPath,"? focusName=",focusName)
    if (fileName.length>0 && fileNamePath!=trimCurrentPath){
        console.log("clear the file editor since we are changing directories")
        console.log("path1=",path)
        saveFile()
        console.log("path2=",path)
        document.querySelector('#fileName').setAttribute('title','')
        document.querySelector('#fileName').innerHTML=""
        editor.setValue("")
      }  
    path=trimSlashes(path) //remove leading and trailing slashes
    console.log("FUNC about to call goLs",path)
      console.log("----------------path=",path,"----------------------")
    var myMap=goLs(path) //returns a map[string]interface{} of full-path filenames for all the files in the path
    var fileList=Object.keys(myMap)
    //console.log("myMap=",myMap)
    console.log("////////////////////////////////////////")
    console.log("//////THE LOST WORLD///////////////////")
    if (fileList.length === 0 && !goIsdir(path)){
        //something went wrong, this is an invalid path
        console.log("invalid path. myMap.length=",fileList.length)
        return
    }
    var newFileDir
    var fileDirList = ""
    $('#fileDirs').empty()
    console.log(".............1")
    backPath=getBackPath(path)
    console.log(".............2")

    console.log("path1="+path+" backPath="+backPath+" fileList.length="+fileList.length)
	const fileMap = {}
    foundGoProgram=false
    console.log("PATH=",path)
    buttonCounter=0
    console.log("myMap=",myMap)
    console.log("fileList=",fileList)
    console.log("fileList.length=",fileList.length)
    //currentPath=path //This is important. It defines the current path we are in
    pathArr=path.split("/")
    //console.log("pathArr=",pathArr)
    
    buttonCounter=0
    /*
    currentDir=pathArr[pathArr.length-1]
    if(pathArr.length>0){
        priorDir=pathArr[pathArr.length-2]
    }else{
        priorDir="?"
    }
    console.log("currentDir=",currentDir)
*/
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
        //build the top horizontal file path
        console.log("build the top horizontal file path thisPath=",thisPath)
        htmlStr+="/<b class='topRow' title="+pathArr[i]+" onclick=showFiles();hideOutput();pathOpen('"+thisPath+"','')>"+trimmed+"</b>"
        
    }
    currentPath=thisPath
    if (htmlStr==""){
        htmlStr="<b class='topRow' title='/' onclick=showNavigation();hideOutput();pathOpen('/','')>/</b>"
        
    }
    $('#fileNavigation').html(htmlStr) //put the new fileNavigation in the html
    //end make top bar

    fileName=document.getElementById('fileName').getAttribute('title')
    console.log("fileName=",fileName)
    //make side bar
    console.log("make side bar fileList=",fileList)
    fileList=fileList.sort()
    for (var i=0;i<fileList.length; i++){
       thisFileDir=fileList[i]
        if (thisFileDir!="/"){
                console.log("fileName=",fileName," path/fileName=",path+"/"+fileName,"thisFileDir=",thisFileDir,"buttonCounter=",buttonCounter)
                    if (focusName==thisFileDir){
                        buttonFocusIndex=buttonCounter //save the index of the file that is currently open because we will come back and focus on it later
                    }
                    //don't just show an empty slash directory at the top
                    $('#fileDirs').append("<button class='leftColumn' style='cursor: pointer;' onclick=pathOpen('"+path+"/"+thisFileDir+"','')>"+thisFileDir+"</button><br\>")                
            buttonCounter++
        }
        if (focusName=="main.go" && fileList[0]=="README.md"){
            //if we are opening a go program, and there is a README.md file, then we want to open the README.md file instead
            buttonFocusIndex=0 //the first item in the list should usually be README.md is that file is present
        }

        console.log("path=",path," thisFileDir=",thisFileDir, "buttonCounter=",buttonCounter)
       
    }
        

    ///////////////
    /*
    var myKeys = Object.keys(myMap); //get list of keys
    endPath=myKeys[0].lastIndexOf('/')
    arr=myKeys[0].split("/")
    console.log("endPath=",endPath,"arr=",arr)
    //for (let [key, isdir] of  myMap.entries()) {
    for (var i=0; i<myKeys.length; i++){
        key=myKeys[i]
        isdir=myMap[key] //unused

        var next = path.lastIndexOf('/') //find last slash in input path
        var afterNext = key.indexOf('/',next+1) //find next folder or file in key
        if (afterNext >= 0){
            newFileDir = key.substr( 0,afterNext+1)
            thisDir = key.substr( next,afterNext-next)
        }else{
            newFileDir = key
            thisDir = key.substr( next)
        }
        priorDir = key.substr( 0,next+1)
        if (fileMap[thisDir]===1){
            //continue
        }else if (thisDir.match(/\.git$|\.gitignore$|\.yml$|\.bash$|Makefile$|bak.README.md$/)){
            console.log("hide hidden file")
        }else{
            fileMap[thisDir]=1
                if (thisDir!="/"){
                    //don't just show an empty slash directory at the top
                    $('#fileDirs').append("<button class='leftColumn' style='cursor: pointer;' onclick=pathOpen('"+newFileDir+"')>"+thisDir+"</button><br\>")
                }
            buttonCounter++
        }
        console.log("path=",path," thisDir=",thisDir," newFileDir=",newFileDir," priorDir=",priorDir, " key=",key,"buttonCounter=",buttonCounter)
        if (!foundGoProgram && thisDir.match(/.go$/)){
            foundGoProgram=true
            //editor.setValue(decoder.decode(filesystem[newFileDir]))
            editor.setValue(decoder.decode(goRead(newFileDir)))
            document.getElementById("fileName").setAttribute("title", newFileDir)
            newFileName=newFileDir.substring(newFileDir.lastIndexOf('/')+1,newFileDir.length) 
            document.getElementById("fileName").innerHTML=newFileName  
        }
    
        arr = priorDir.split("/")
        var htmlStr=""
        var arrPath="/"
        for (i = 1; i < arr.length - 1; i++) {
            arrPath+=arr[i]+"/"
            trimmed=arr[i]
            end=arr[i].indexOf("@")
            if (end>0){
                trimmed=arr[i].substring(0,end) //truncate anything past the @ character
            }
            //build the top horizontal file path
            
            htmlStr+="/<b class='topRow' title="+arr[i]+" onclick=showFiles();hideOutput();pathOpen('"+arrPath+"')>"+trimmed+"</b>"
            
        }
        pwd=arr[arr.length-2]
        if (htmlStr==""){
            htmlStr="<b class='topRow' title='/' onclick=showNavigation();hideOutput();pathOpen('/')>/</b>"
           
        }
        $('#fileNavigation').html(htmlStr) //put the new fileNavigation in the html
    }
    */ 
    if(document.getElementById('fileDirs').getElementsByTagName('button').length>buttonFocusIndex){
        document.getElementById('fileDirs').getElementsByTagName('button')[buttonFocusIndex].focus()
       console.log("FUNC After makeFileNavigation focusIndex=",buttonFocusIndex)
       console.log("FUNC path=",path)
    }  else{
        //alert("B focusIndex="+buttonFocusIndex+" is out of range")
        document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
    }
    console.log("done nav path=",path)
    console.log("done nav currentPath=",currentPath)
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


