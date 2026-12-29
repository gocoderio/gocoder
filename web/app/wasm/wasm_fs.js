//main javascript
const encoder = new TextEncoder('utf-8'); //dupes, but needed
const decoder = new TextDecoder('utf-8'); //
var filesystem = {};
var backPath
let workingDirectory = '/';
var buttonFocusIndex = 0 //used to keep track of which button is focused in the file menu

function ls(path){
    arr=goLs(path)
    return arr
}

function saveFile(){
    //be careful about starting recursive loop here, 
    //this gets called by pathOpen
    var filename=document.getElementById('fileName').getAttribute('title')
    if (filename.length==0){
        debugLog("saveFile() filename is undefined, so return")
        return
    }
    debugLog("FUNC saveFile()=[",filename,"]")
    goAddFile(filename, editor.getValue())
    if (filename.endsWith('README.md')){
        debugLog("saveFile() is a README.md, so showReadme()")
        runReadme(filename)
    }
}
function showFiles(){
    debugLog("FUNC showFiles()")
    
    document.querySelector("#modal-button").value = 'Help';
    document.querySelector("#modal-answer").innerHTML = '';
    
    document.querySelector("#readme").style.display = 'none';
    document.querySelector("#files").style.display = 'block';
    showNavigation()

    focusList()
}

//not used yet

//pass in the current full directory path, get back a list of full path directories/files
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
// defaultFile is the file of a folder to open in the editor, with its README.md beside it: a Go file,
// main.go first, or start.js, or the start of a web page, or another file that is there. names are the
// folder's files; exists tells whether a path is there, for files in folders such as src/main.tsx. A
// folder with nothing else gets main.go, to write.
function defaultFile(folder, names, exists) {
  exists = exists || function (path) { return easyfs.exists('/' + path) }
  const at = function (name) { return folder + '/' + name }
  if (names.includes('main.go')) return at('main.go')
  if (names.includes('start.js')) return at('start.js')
  const go = names.find(function (name) { return name.endsWith('.go') && !name.endsWith('_test.go') }) || names.find(function (name) { return name.endsWith('.go') })
  if (go) return at(go)
  for (const name of ['src/main.tsx', 'src/main.ts', 'src/main.jsx', 'src/main.js', 'src/index.tsx', 'src/index.ts', 'src/index.jsx', 'src/index.js']) {
    if (exists(at(name))) return at(name)
  }
  for (const name of ['index.html', 'package.json']) if (names.includes(name)) return at(name)
  for (const name of ['main.c', 'main.cpp', 'main.cc', 'main.cxx', 'src/main.c', 'src/main.cpp', 'src/main.cc', 'src/main.cxx']) if (exists(at(name))) return at(name)
  const other = names.find(function (name) { return name !== 'README.md' && /\.[A-Za-z0-9]+$/.test(name) && isText(name) })
  return at(other || 'main.go')
}

// hasReadme tells whether a folder has something to show at the left: its README.md, or, at the top of a
// repository (home/src/github.com/user/repo), the MENU.md with its lessons.
function hasReadme(folder) {
    folder = trimSlashes(folder)
    return easyfs.exists('/' + folder + '/README.md') || (folder.split('/').length === 5 && easyfs.exists('/' + folder + '/MENU.md'))
}

// openWithoutReadme opens a file in the editor with the list of files beside it, as when the page loads:
// a README opens on request or when its folder is clicked. folder is the one to list, when it is not that
// of the file. file can be '': then only the folder opens.
function openWithoutReadme(file, folder) {
    file = trimSlashes(file)
    showFiles()
    makeFileNavigation(folder || getPath(file), '')
    if (file !== '') openInEditor(file)
    else document.querySelector('#fileName').textContent = '' //the page starts with the name main.go there
    markOpenFile()
    fileStore.changed()
}

function runReadmeFolder() {
    const folder = trimSlashes(currentPath)
    const root = selectedRoot(folder) || (folder.startsWith(PROJECTS + '/') ? folder.split('/').slice(0, 4).join('/') : '')
    return [folder, root].find(dir => dir && easyfs.exists('/' + dir + '/README.md'))
}
function updateRunReadme(prepare = false) {
    const folder = trimSlashes(currentPath)
    document.getElementById('openRunReadme').hidden = !runReadmeFolder()
    // Lessons need their menu for completion and Next even when navigation is closed.
    if (prepare && !document.querySelector('#lessonMenu') && folder.startsWith('home/src/github.com/') && hasReadme(folder)) {
        runReadme(folder + '/README.md', 'prepare')
    }
}
function openRunReadme() {
    const folder = runReadmeFolder()
    if (!folder) return updateRunReadme()
    if (document.querySelector('#readmeFolder')?.title === '/' + folder && document.querySelector('#readme').style.display === 'block') return showNavigation()
    runReadme(folder + '/README.md', 'open')
}

function pathOpen(filepath,focusName,openRightSide){
    if (typeof checkout !== 'undefined' && !checkout.contains(filepath)) return
    debugLog("FUNC pathOpen(",filepath,",",focusName,",",openRightSide,")")
    fileStore.saveEditor() //or what the user typed would be lost
    fileStore.changed()
    if (arguments.length<3){
        openRightSide=true
    }
    closeFileView()
    if (!isText(filepath)) {
        //show it over the editor, and leave what is open there
        const folder = getPath(trimSlashes(filepath))
        if (trimSlashes(currentPath) !== folder) pathOpen(folder, '', false)
        openFileView(filepath)
        return
    }
    document.querySelector("#modal-container").style.display = 'none'; //close AI modal
    //document.querySelector("#modal-button").style.visibility = 'hidden';
    document.querySelector("#modal-button").value = 'Help';
    document.querySelector("#modal-answer").innerHTML = '';

    document.querySelector("#readmeContent").innerHTML = "";
    hideNextLink() //runReadme puts the lesson back, and a run shows the link again
    arr = filepath.split("/")
    filepath=trimSlashes(filepath) //remove any leading and trailing slashes
    currentPath=trimSlashes(currentPath) //remove any leading and trailing slashes

    
    filearr=goLs(filepath)
    fileList=Object.keys(filearr)
  
    if (goIsdir(filepath)){
        debugLog("It's a dir, path=",filepath)
        makeFileNavigation(filepath,focusName) //passthrough from pathOpen argument
        //debugLog("done makeFileNavigation, currentPath=",currentPath)
        //debugLog("openInEditor: fileList.length=",fileList.length,"fileList=",fileList)
 
        if (hasReadme(filepath)){
            runReadme(filepath+"/README.md")
            openFileName=document.querySelector("#fileName").title
            if (openFileName.length==0){
                openInEditor(defaultFile(filepath, fileList)) // a file that is there, not main.go in a folder without Go
            }
        }
        

    }else{
        debugLog("it's a file (not a directory)")
        let path=filepath.substring(0,filepath.lastIndexOf('/')+1) //cuts off the filename. A local variable: Go uses the global one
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
                openInEditor(defaultFile(trimSlashes(path), Object.keys(goLs(trimSlashes(path))))) // a file that is there, not main.go in a folder without Go
            }
            
        }else{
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
  debugLog('Captured scroll position from bottom:', scrollPosFromBottom);
}

function restoreScrollPosition() {
  const div = document.querySelector('#readmeContent');
  if(lastScrollTop==0){
    return; //don't restore if we are at the top
  }
  div.scrollTop = div.scrollHeight - div.clientHeight - scrollPosFromBottom;
  debugLog('Restored scroll position from bottom:', scrollPosFromBottom);
}
//toggleContents scrolls a lesson to the list of lessons below it, or back to the top.
function toggleContents() {
    const panel = document.getElementById('readmeContent')
    const head = document.getElementById('readmeHead').getBoundingClientRect()
    const below = document.getElementById('lessonMenu').getBoundingClientRect().top - head.bottom
    const left = panel.scrollHeight - panel.clientHeight - panel.scrollTop
    if (below > 1 && left > 1) panel.scrollTop += below
    else panel.scrollTop = 0
}
//readmeLinks prepares the links in the HTML of the README.md of a folder: a website opens in a new tab, and
//a file or folder opens in GoCoder (data-open has its path).
function readmeLinks(html, folder){
    folder = trimSlashes(folder)
    const page = document.createElement('template')
    page.innerHTML = html
    page.content.querySelectorAll('a[href]').forEach(function (a) {
        const href = a.getAttribute('href').trim()
        if (a.querySelector('img[src*="gocoder.png"]') || href.startsWith('https://go.dev/tour/')) {
            a.remove() //a picture of GoCoder itself, and the link to the original tour: only for readers on GitHub
        } else if (/^(https?:)?\/\//i.test(href)) {
            a.target = '_blank'
            a.rel = 'noopener'
        } else if (/^[a-z][a-z0-9+.-]*:/i.test(href)) {
            if (!/^mailto:/i.test(href)) a.removeAttribute('href')
        } else if (!href.startsWith('#')) {
            //a link that starts with a slash is from the top of the repository, as on GitHub
            const top = href.startsWith('/') ? folder.split('/').slice(0, 5).join('/') : folder
            let path = new URL(href.replace(/^\/+/, ''), 'http://files/' + top.split('/').map(encodeURIComponent).join('/') + '/').pathname
            try { path = decodeURIComponent(path) } catch (err) {} //a name with a % in it
            a.dataset.open = path.replace(/\/[^\/]+\.go$/, '/') //the folder of a program, which also opens its README
        }
    })
    return page.innerHTML
}
document.addEventListener('click', function (event) {
    const a = event.target.closest('#readmeContent a[href]')
    if (!a) return
    if (a.dataset.open !== undefined) {
        event.preventDefault()
        if (easyfs.exists(a.dataset.open.replace(/(.)\/$/, '$1'))) pathOpen(a.dataset.open, '', false)
        else document.querySelector('#output').textContent = 'There is no ' + a.dataset.open + ' here.'
    } else if (!a.onclick && a.getAttribute('href').length > 1 && a.getAttribute('href').startsWith('#')) {
        //a heading, named as GitHub does
        event.preventDefault() //the address of the page says which module to open
        const name = decodeURIComponent(a.getAttribute('href').slice(1)).toLowerCase()
        const heading = [...document.querySelectorAll('#readmeContent :is(h1, h2, h3, h4, h5, h6)')].find(function (h) {
            return h.id === name || h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-') === name
        })
        if (heading) heading.scrollIntoView({ block: 'start' })
    }
})

//readmeHead is the bar above a README, like the one above the file list. Only lessons have the last three
//buttons: runReadme shows those that lead somewhere.
const readmeHead = `<div id="readmeHead" class="panelHead">
<button type="button" id="filesButton" aria-label="show the files" title="Show the files" onclick="showFiles()"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 12.7V3.3h4.4l1.5 1.9h6.5v7.5z"/></svg></button>
<b id="readmeFolder"></b>
<button type="button" id="editReadme" aria-label="edit README" title="Edit README"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14l.8-3.4L11.5 2l2.5 2.5-8.6 8.7zM9.5 4 12 6.5"/></svg></button>
<button type="button" id="contentsButton" aria-label="go to the list of lessons, or back to the top" title="List of lessons" onclick="toggleContents()" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4H14M5.5 8H14M5.5 12H14M2.3 4h.01M2.3 8h.01M2.3 12h.01"/></svg></button>
<button type="button" id="prevButton" aria-label="previous lesson" title="Previous lesson" onclick="prevOpen()" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3 5 8l5 5"/></svg></button>
<button type="button" id="nextButton" aria-label="next lesson" title="Next lesson" onclick="nextOpen()" hidden><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m6 3 5 5-5 5"/></svg></button>
</div>`

//folderTitle is the name of a folder without the number that puts lessons in order, as in the path above.
function folderTitle(path) {
    return trimSlashes(path).split('/').pop().replace(/^_\d+_/, '') || '/'
}

//import markdownItHtml from 'markdown-it-html';
//process the markdown file and display it in the readme window
//must include README.md in the filepath
function runReadme(filepath, mode){
    debugLog("md.options.html=",md.options.html)
    strData=goRead(filepath)
    
    var result = md.render(strData) //(editor.getValue())            
    //rewrite relative links to add the current path in the file tree
    //debugLog("README.md result=",result)
    justPath=filepath.replace(/\/README.md$/, '') //also could have used getPath(filepath)
    //result = result.replace(/```mermaid([\s\S]*?)```/g, (match, innerContent) => {
    //    return '<div id="chart" class="mermaid">' + innerContent + '</div>';
    //});
    result=readmeLinks(result, justPath)
    if (mode !== 'prepare') {
        document.querySelector('#files').style.display = 'none'
        document.querySelector('#readme').style.display = 'block'
        showNavigation()
    }
    
    document.querySelector("#settings-btn").style.display = 'block';
    document.querySelector("#readmeContent").innerHTML = readmeHead + result
    document.querySelector('#readmeHead #editReadme').onclick = () => toggleEditor(filepath)
    document.querySelector("#readmeFolder").textContent = folderTitle(justPath)
    document.querySelector("#readmeFolder").title = '/' + justPath
   
    // Select all elements with the target class
    const elementsWithClass = document.querySelectorAll('.language-mermaid, #readmeContent div.mermaid');
    // Loop over the elements and perform an action for each one
    elementsWithClass.forEach(element => {
    // Your action or operation on each element, for example:
    debugLog("element=",element);
    renderChart(element) //render the mermaid markdown chart if there is one in the readme. ID must be 'chart'
    });
   
    if (!mode) document.querySelector('#output').innerHTML = ''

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
            var menuResult = md.render(menu)
            const lessons = document.createElement('div')
            lessons.id = 'lessonMenu'
            lessons.innerHTML = menuResult
            document.querySelector('#readmeContent').append(document.createElement('hr'), lessons)
            // A lesson that is not open yet says so in its title, which would hide its name.
            lessons.querySelectorAll('a[title]').forEach(function (a) {
                if (a.textContent.trim() !== '') a.setAttribute('aria-label', a.textContent.trim() + ' (' + a.title + ')')
            })
            document.querySelector('#contentsButton').hidden = false
            document.querySelector('#prevButton').hidden = lessonBeside(justPath, -1) === null
            document.querySelector('#nextButton').hidden = lessonBeside(justPath, 1) === null
        }else{
            debugLog("------------------------------- NOTHING -----------------------------------------")
        }
    }
    
    goDom(filepath) //update the dom with data from the go side (like completion checkmarks and the TOC)
   
    var xx=findLastCheckmark() // need to process the checkmarks after the menu is rendered
    debugLog("lastCheck after pathOpen rendered the menu",xx)
   if (!mode) hideNextLink() // wait for a correct answer
    
   const e = document.getElementById(justPath)
   debugLog("eeeeeeee=",justPath)

   if(e){
    debugLog("eee found the element")
    e.style.fontWeight="bold";
   }
}
var backFile=""
function toggleEditor(file){
    if (file.startsWith("/")){
        file=file.substring(1) //remove the leading slash
    }
    if (file==document.querySelector("#fileName").title && backFile!=""){
        debugLog("toggleEditor: backFile=",backFile)
        openInEditor(backFile)
    }else{
        debugLog("toggleEditor: file=",file)
        backFile=document.querySelector("#fileName").title
        debugLog("backFile=",backFile)
        openInEditor(file)
    }
}
//should be a file, not just the path
function openInEditor(filepath){
    if (typeof checkout !== 'undefined' && !checkout.contains(filepath)) return
    fileStore.saveEditor()
    filepath=trimSlashes(filepath) //always remove leading and trailing slashes
    if (goIsdir(filepath)){
        runReadme(filepath+"/README.md")
        myMap=goLs(filepath) //returns a map[string]interface{} of full-path filenames for all the files in the path
        fileList=Object.keys(myMap)
        for (i=0;i<fileList.length;i++){
            if (fileList[i].endsWith(".go")){
                openInEditor(filepath+"/"+fileList[i])
                return
            }
        }
    }else if (!isText(filepath)) {
        openFileView(filepath)
    }else{
        debugLog("openInEditor: filepath is a file, not a directory")
        document.querySelector("#openFile").innerHTML = filepath;
        editorMode(filepath) //the colors for its language
        editor.setValue(goRead(filepath))
        if (window.self == window.top){
            debugLog("openInEditor: we are not in an iframe, so set focus to the editor")
            editor.display.input.focus() //only set focus if we are not in an iframe
        }else{
            debugLog("openInEditor: we are in an iframe, so do not set focus to the editor")
        }
        document.getElementById("fileName").setAttribute("title", filepath)
        newFileName=filepath.substring(filepath.lastIndexOf('/')+1,filepath.length) //just the end of the path 
        document.getElementById("fileName").innerHTML=newFileName
        document.getElementById("fileName").setAttribute("aria-label", "save " + newFileName)
    }
}
function selectedRoot(path, session = checkout) {
    if (!session.locked || !session.name) return ''
    const root = PROJECTS + '/' + session.name
    path = trimSlashes(path)
    return path === root || path.startsWith(root + '/') ? root : ''
}
function getBackPath(path){
    debugLog("FUNC getBackPath(",path,")")
    path=trimSlashes(path)
    if (path=="home"){
        return "home"
    }
    lastSlash =  path.lastIndexOf('/') //second to last slash
    backPath=path.substring(0,lastSlash)
    return backPath
}

function toggleFiles(folder) {
    const open = document.getElementById('first').offsetWidth > 0
    const files = document.getElementById('files').style.display !== 'none'
    if (open && files && (!folder || trimSlashes(folder) === trimSlashes(currentPath))) {
        closeNavigation()
        document.getElementById('filesToggle').focus()
        return
    }
    showFiles()
    if (folder) pathOpen(folder, '', true)
}

function showNavigation(){
    const lesson = document.querySelector('#readme').style.display === 'block'
    document.getElementById('first').inert = false
    document.getElementById('first').style.width = lesson ? 'max(32%, 230px)' : '240px'
    document.getElementById('filesToggle').setAttribute('aria-expanded', String(!lesson))
}

function closeNavigation(){
    document.getElementById('first').inert = true
    document.getElementById('first').style.width = '0px'
    document.getElementById('filesToggle').setAttribute('aria-expanded', 'false')
}

function getPath(fileName){
    return fileName.substring(0,fileName.lastIndexOf('/')) //strip the filename off (without the trailing slash)
}
//this creates the top path breadcrumb navigation and also the left side file and folder list
//focusName is the name of the file or folder we last visited, path is where we want to go in the horizontal navigation/filelist
//at the end we set the currentPath to match the path at the top navigation
function makeFileNavigation(path,focusName){
    if (typeof checkout !== 'undefined' && !checkout.contains(path)) return
    fileName=document.querySelector('#fileName').getAttribute('title')
    
    var fileNamePath=fileName //first assume the path is a directory, so we don't need to strip the filename off
    if (!goIsdir(path)){
        debugLog("makeFileNavigation is a file")
        getPath(fileName)
    }
    trimCurrentPath=trimSlashes(currentPath)
    if (fileName.length>0 && fileNamePath!=trimCurrentPath){
        document.querySelector('#fileName').setAttribute('title','')
        document.querySelector('#fileName').innerHTML=""
        editor.setValue("")
      }  
    path=trimSlashes(path) //remove leading and trailing slashes
    //debugLog("FUNC about to call goLs",path)
    //debugLog("----------------path=",path,"----------------------")
    var myMap=goLs(path) //returns a map[string]interface{} of full-path filenames for all the files in the path
    var fileList=Object.keys(myMap)
    debugLog("//////THE LOST WORLD///////////////////")
    if (fileList.length === 0 && !goIsdir(path)){
        //something went wrong, this is an invalid path
        debugLog("invalid path. myMap.length=",fileList.length)
        return
    }
    var newFileDir
    var fileDirList = ""
    $('#fileDirs').empty()
    backPath=getBackPath(path)

	const fileMap = {}
    foundGoProgram=false
    buttonCounter=0
    pathArr=path.split("/") 
    buttonCounter=0
    
    //make top bar
    var htmlStr=""
    var thisPath="/"
    const selected = selectedRoot(pathArr.join('/'))
    for (i = 0; i < pathArr.length; i++) {
        thisPath+=pathArr[i]+"/"
        trimmed=pathArr[i]
        end=pathArr[i].indexOf("@")
        if (end>0){
            trimmed=pathArr[i].substring(0,end) //truncate anything past the @ character
        }
        trimmed = pathArr[i].replace(/_\d+_/g, "")

        //build the top horizontal file path
        if (selected && thisPath.length <= selected.length + 1) continue
        htmlStr+="/<b class='topRow afile' role='button' tabindex='0' aria-label='open folder "+trimmed+"' title="+pathArr[i]+" onclick=toggleFiles('"+thisPath+"')>"+trimmed+"</b>"
        
    }
    currentPath=thisPath
    updateRunReadme()
    projectBar.selectPath(thisPath)
    optionsFolder(currentPath)
    if (htmlStr==""){
        htmlStr="<b class='topRow' role='button' tabindex='0' aria-label='open folder /' title='/' onclick=toggleFiles('/')>/</b>"
        
    }
    $('#fileNavigation').html(htmlStr) //put the new fileNavigation in the html
    //end make top bar

    fileName=document.getElementById('fileName').getAttribute('title')
    //make side bar
    debugLog("make side bar fileList=",fileList)
    listFiles(path, focusName)

    focusList()
}

//isApiFolder reports whether the files of a folder come from window.gocoder: see js/projects.js.
function isApiFolder(path) {
    return path === SCRATCH || fileStore.isApiFolder('/' + path)
}
function apiBadge() {
    const badge = document.createElement('span')
    badge.className = 'apiBadge'
    badge.textContent = 'AI'
    badge.title = 'Made by an AI assistant or a script, through window.gocoder'
    return badge
}

//listFiles fills the list at the left with what is in the folder path: the folders, then the files.
//The names are added as text, because a name can have any character in it. focusName is the one to focus on.
function listFiles(path, focusName) {
    path = trimSlashes(path)
    const list = document.getElementById('fileDirs')
    const here = document.getElementById('folderName')
    here.textContent = folderTitle(path)
    here.title = '/' + path
    if (path.split('/').some(function (name, i, all) { return isApiFolder(all.slice(0, i + 1).join('/')) })) here.append(apiBadge())
    const back = document.getElementById('backButton')
    back.hidden = !!path && selectedRoot(path) === path
    back.disabled = back.hidden || path === '' || path === 'home'
    const entries = Object.keys(goLs(path)).filter(function (name) { return name !== '/' }).map(function (name) {
        return { name: name, key: name.toLowerCase(), folder: goIsdir(path + '/' + name) }
    }).sort(function (a, b) {
        if (a.folder !== b.folder) return a.folder ? -1 : 1
        return a.key < b.key ? -1 : a.key > b.key ? 1 : 0
    })
    list.replaceChildren(...entries.map(function (entry) {
        const row = document.createElement('button')
        row.type = 'button'
        row.className = 'leftColumn' //cc.js moves between these with the arrow keys
        row.textContent = entry.name
        row.title = entry.name //a long name is cut off
        row.dataset.path = trimSlashes(path + '/' + entry.name)
        if (entry.folder) {
            row.dataset.folder = ''
            row.setAttribute('aria-label', 'folder ' + entry.name)
        }
        if (entry.folder && isApiFolder(row.dataset.path)) {
            row.append(apiBadge())
            row.setAttribute('aria-label', 'folder ' + entry.name + ', made by an AI assistant or a script')
        }
        row.onclick = function () { pathOpen(path + '/' + entry.name, '', false) }
        return row
    }))
    showTrash(null) //its row is gone
    const tests = path.startsWith('home/src/') && entries.some(function (entry) { return !entry.folder && entry.name.endsWith('_test.go') }) || tsTestsIn(path) !== '' || ccode.testsIn(path) !== ''
    document.getElementById('testButton').style.display = tests ? '' : 'none'
    const index = function (name) { return entries.findIndex(function (entry) { return entry.name === name }) }
    buttonFocusIndex = index(focusName)
    if (focusName === 'main.go' && index('README.md') >= 0) buttonFocusIndex = index('README.md') //the lesson comes first
    markOpenFile()
}

//canDelete tells whether a path in the list gets a trash can: not the folders that hold all the others.
function canDelete(path) {
    path = trimSlashes(path)
    return path.includes('/') && path !== 'home/src' && path !== PROJECTS && easyfs.exists('/' + path)
}

//showTrash puts the trash can at the end of a row of the list, or hides it when row is null. There is one, beside the
//list and not in it, as the arrow keys go through the buttons there.
function showTrash(row) {
    const trash = document.getElementById('trashButton')
    if (row === null || !canDelete(row.dataset.path)) {
        trash.style.display = 'none'
        return
    }
    const at = row.getBoundingClientRect(), files = document.getElementById('files').getBoundingClientRect()
    trash.style.display = 'block'
    trash.style.top = at.top - files.top + (at.height - trash.offsetHeight) / 2 + 'px'
    trash.style.left = at.right - files.left - trash.offsetWidth - 2 + 'px'
    trash.setAttribute('aria-label', 'delete ' + row.title)
    trash.title = 'Delete ' + row.title
    trash.dataset.path = row.dataset.path
}
document.addEventListener('pointerover', function (event) {
    if (event.pointerType === 'touch' || !event.target.closest || event.target.closest('#trashButton')) return
    showTrash(event.target.closest('#fileDirs button'))
})
document.addEventListener('scroll', function (event) {
    if (event.target.id === 'fileDirs') showTrash(null)
}, true)
document.addEventListener('keydown', function (event) {
    const row = event.key === 'Delete' && event.target.closest && event.target.closest('#fileDirs button')
    if (row) askDelete(row.dataset.path)
})

//askDelete asks whether to delete a file or folder, and says how many files that are.
function askDelete(path) {
    path = trimSlashes(path)
    if (!canDelete(path) || document.getElementById('deleteQuestion')) return
    fileStore.saveEditor()
    const folder = easyfs.stat('/' + path).isDirectory
    const count = folder ? filesIn('/' + path).length : 1
    const files = count.toLocaleString('en-US') + (count === 1 ? ' file' : ' files')
    const box = document.createElement('dialog')
    box.id = 'deleteQuestion'
    box.setAttribute('aria-labelledby', 'deleteTitle')
    const add = function (tag, text, parent) {
        const element = document.createElement(tag)
        element.textContent = text
        parent.append(element)
        return element
    }
    add('h2', 'Are you sure?', box).id = 'deleteTitle'
    add('p', 'Delete the ' + (folder ? 'folder ' : 'file ') + path.split('/').pop() + '?', box).title = '/' + path
    add('p', count === 0 ? 'The folder has no files in it.' : files + ' will be deleted' + (folder ? ', counting those in the folders inside.' : '.'), box).className = 'deleteCount'
    add('p', 'This cannot be undone.', box)
    const buttons = add('div', '', box)
    const yes = add('button', count === 0 ? 'Delete the folder' : 'Delete ' + files, buttons)
    const no = add('button', 'Cancel', buttons)
    yes.type = no.type = 'button'
    yes.id = 'deleteYes'
    no.id = 'deleteNo'
    no.autofocus = true
    yes.onclick = function () {
        box.close()
        deletePath(path)
    }
    no.onclick = function () { box.close() }
    box.onkeydown = function (event) { event.stopPropagation() } //Escape is for the question, not for the list
    box.onclose = function () { box.remove() }
    document.body.append(box)
    box.showModal()
}

//deletePath deletes a file, or a folder with all that is in it, and shows what is left.
function deletePath(path) {
    path = trimSlashes(path)
    if (!canDelete(path)) return
    fileStore.saveEditor() //now, or it would make the file again
    const shown = document.querySelector('#fileView b')
    if (shown && (trimSlashes(shown.title) + '/').startsWith(path + '/')) closeFileView()
    const row = [...document.querySelectorAll('#fileDirs button')].findIndex(function (row) { return row.dataset.path === path })
    easyfs.remove('/' + path)
    if (getPath(path) === PROJECTS) dropSupaSecrets(path)
    fileStore.changed()
    closeRemoved()
    listFiles(currentPath, '')
    const rows = document.getElementById('fileDirs').children
    buttonFocusIndex = Math.min(Math.max(row, 0), rows.length - 1) //the keyboard goes to the next one
    focusList()
}

//markOpenFile highlights the open file in the list: the one shown over the editor, or else the one in it.
function markOpenFile() {
    const shown = document.querySelector('#fileView b')
    const open = trimSlashes((shown && shown.title) || document.getElementById('fileName').title)
    document.querySelectorAll('#fileDirs button').forEach(function (row) {
        if (row.dataset.path === open) row.setAttribute('aria-current', 'true')
        else row.removeAttribute('aria-current')
    })
}

//focusList puts the keyboard in the list, at buttonFocusIndex or else at the open file. Not in an iframe: it would scroll the page around it.
function focusList() {
    if (window.self !== window.top) return
    markOpenFile()
    const rows = document.getElementById('fileDirs').children
    const row = rows[buttonFocusIndex] || document.querySelector('#fileDirs [aria-current]') || rows[0] || document.getElementById('backButton') //an empty folder has no rows
    row.focus()
}

//askNewFile shows or hides the box for the name of a new file.
function askNewFile(show) {
    const form = document.getElementById('newFileForm')
    form.style.display = show ? 'block' : 'none'
    document.getElementById('newFile').setAttribute('aria-expanded', show)
    if (!show) return
    askPackage(false)
    const input = document.getElementById('newFileName')
    input.value = ''
    input.focus()
}

//addNewFile makes a file in the open folder, or opens the one that has that name.
function addNewFile(name) {
    name = trimSlashes(name.trim())
    if (name === '') return
    askNewFile(false)
    const folder = trimSlashes(currentPath)
    const path = folder + '/' + name
    if (!easyfs.exists('/' + path)) {
        let text = ''
        if (name.endsWith('.go')) {
            //an empty .go file would stop the program next to it from running
            const inside = path.slice(0, path.lastIndexOf('/'))
            const other = Object.keys(goLs(inside)).find(function (f) { return f.endsWith('.go') && !f.endsWith('_test.go') })
            const found = other && /^package[ \t]+(\w+)/m.exec(goRead(inside + '/' + other))
            text = 'package ' + (found ? found[1] : 'main') + '\n'
        }
        goAddFile(path, text)
    }
    pathOpen(path, '', false)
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


function click(selector) {
    $(selector)[0].click();
}
function highlightCodeMirrorRow(editor, rowNumber, color) {
    let lineHandle = editor.getLineHandle(rowNumber);
    editor.addLineClass(lineHandle, 'wrap', color); //red bug line, grey debug line, class defined in index.html
    editor.setCursor({ line: rowNumber, ch: 0 });
}

