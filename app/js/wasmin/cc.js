	  var start
var editor
var fromEditor=false
	  $(document).ready(function(){

    var codeText = $(".codemirror-textarea")[0];
    editor = CodeMirror.fromTextArea(codeText, {
        lineNumbers : true,
        //theme: "dracula", //themes don't work yet
        matchBrackets: true,
        indentUnit: 2,
        tabSize: 2,
	indentWithTabs: true,
        //mode: "text/x-go"
	highlightSelectionMatches: {showToken: /\w/, annotateScrollbar: true},
	mode: {name: "go", globalVars: true}
    });
    editor.on("keydown", function (cm, event) {
	//alert("code="+window.event.keyCode)
    console.log("key=",event.keyCode,"editor.getCursor=",editor.getCursor())

	if (event.keyCode == 13) {
	    //13 is enter key. control-key command-enter / command-return to run the code. escape key to close the file menu
	    var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode) //keycode mapping keymap command-enter in the editor so the meta-enter key to call runner
            console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
	    if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r' && event.shiftKey ){
		//with shift key means to run test
		console.log("----------------------------")
		console.log("call gorunner test!!"+event.keyCode)
		runner("test")
	    }else if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == '\r'){
		console.log("----------------------------")
		console.log("call gorunner run!!"+event.keyCode)
		runner("run")
	    }
	}else if (event.keyCode == 83){
	    //116='s' 83=S
	    var char = (event.metaKey ? '⌘-' : '') + String.fromCharCode(event.keyCode)
	    console.log('char='+char+' keyConde='+event.keyCode+' char[0]='+char.charCodeAt(0)+' char[1]='+char.charCodeAt(1)+"char[2]="+char.charCodeAt(2)+"char.len="+char.length)
	    if (char.length==3 && char[0] == '⌘' && char[1] == '-' && char[2] == 'S'){
		event.preventDefault();
		console.log("----------------------------")
		console.log("call gorunner save!!"+event.keyCode)
		//save file
		saveFile()

	    }
	}else if (event.keyCode == 37 && editor.getCursor().line==0 && editor.getCursor().ch==0) {
        //if cursor is in top left corner and user presses left arrow, then go back to the file menu
        //alert("1classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
    
        showFiles(); //show the file menu on the left (first time it will be hidden)
        fromEditor=true
	}else if (
	    !(event.ctrlKey) &&
		(event.keyCode >= 65 && event.keyCode <= 90) || 
		(event.keyCode >= 97 && event.keyCode <= 122) || 
		(event.keyCode >= 46 && event.keyCode <= 57)
	    ||(event.keyCode == 190)
	) {
	    CodeMirror.commands.autocomplete(cm, null, {completeSingle: false});
	}
    });    
});

document.onkeydown = function(evt) {
    console.log("FUNC key=",evt.keyCode,"num buttons=",document.getElementById('fileDirs').getElementsByTagName('button').length)

    if (event.keyCode == 27 ) {
        //esc-key escape key to toggle the file menu
        toggleNavigation(); //show the file menu on the left (first time it will be hidden)
    }
   // alert("classname="+document.activeElement.className+" id="+document.activeElement.id+" tagname="+document.activeElement.tagName)
    if (document.activeElement.className=="leftColumn") {
        console.log("FUNC key=",evt.keyCode)
        if (event.keyCode == 38 ) {
            //up-key to move up the file menu
            event.preventDefault();
            //document.getElementById('fileDirs').getElementsByTagName('button')[0].focus()
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            console.log("activeButton="+activeButton+" lastButton="+lastButton)
            nextActiveButton=activeButton-1
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=lastButton //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    

        }else if (event.keyCode == 40 ) {
            //ArrowDown down-key to move down the file menu
            event.preventDefault();
            lastButton=document.getElementById('fileDirs').getElementsByTagName('button').length-1
            activeButton=findActiveButton()
            nextActiveButton=activeButton+1
            console.log("activeButton="+activeButton+" lastButton="+lastButton+" nextActiveButton="+nextActiveButton)
            if (nextActiveButton>lastButton || nextActiveButton<0) {
                nextActiveButton=0 //wrap around to the top (the indexOf will also return -1 if not found)
            }
            document.getElementById('fileDirs').getElementsByTagName('button')[nextActiveButton].focus()    
        }else if (event.keyCode == 37) {
            //ArrowBack left-key to move back down the file menu closer to /home (left arrow)
            event.preventDefault();
            console.log("AA")
            if (fromEditor) {
                console.log("BB")
                buttonName=document.getElementById("fileName").innerHTML
                console.log("FUNC cc.js here currentPath",currentPath,",",buttonName)
                pathOpen(currentPath,buttonName)
                showFiles()
                fromEditor=false
            }else{
                console.log("CC")
                arr = currentPath.split("/")
                buttonName=arr[arr.length-1]
                
                console.log("FUNC cc.js here backPath",backPath,"currentPath",currentPath,"buttonName=",buttonName)
                pathOpen(backPath,buttonName)
            }
            console.log("DD")


        }else if (event.keyCode == 39 ) {
            //ArrowForward right-key to move forward up the file menu closer to the files at the end (right arrow), same effect as a click or enter key
            event.preventDefault();
            document.activeElement.click()
        }
    }
    console.log("FUNC YO cc.js ",evt.keyCode);
}

function findActiveButton() {
    //find the index of the active button in the file menu
    for (i=0;i<document.getElementById('fileDirs').getElementsByTagName('button').length;i++) {
        if (document.getElementById('fileDirs').getElementsByTagName('button')[i]==document.activeElement) {
            return i
        }
    }
    return -1
}


$(document).ready(function() {
    //initSharing({
    //    codeEl: '#code',
    //    shareEl: '#share',
    //    shareURLEl: '#shareURL',
    //});
    $('#code').linedtextarea();
    $('#code').attr('first', 'off');
    if (!WebAssembly || !WebAssembly.instantiate) {
        $('#run').val('Unsupported Browser');
        $('#controls input').attr('disabled', true);
        return;
    }
 
    let cmds = {};
    let saveResult = {}; //unused , this is a placeholder to cache the compiled wasm instances in a hash table
    const exec = (wasm, name, args) => new Promise((resolve, reject) => {
        const go = new Go();
        go.exit = resolve;
        go.argv = go.argv.concat(args || []);
	WebAssembly.instantiate(wasm, go.importObject).then((result) => go.run(result.instance)).catch(reject);
    });

    playground({
	codeEl: '#code',
	outputEl: '#output',
	runEl: '#run',
	enableHistory: false,
	enableShortcuts: true,
        transport: {
            Run: (body, output) => {
                const decoder = new TextDecoder('utf-8');
		const encoder = new TextEncoder('utf-8');
		goStderr = (buf) => {
                    output({
                        Kind: 'stderr',
                        Body: decoder.decode(buf),
                    });
                };
	    }
	}
    });
    
		    $('#controls input').attr('disabled', false);                   
});
