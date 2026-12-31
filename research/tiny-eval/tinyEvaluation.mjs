let W=[..."VI[DDOQ>BDYCWObbcbOZ[[]YXZOdbbOYZZ[ZYYYOcbOa[XK]O[XUOdOa``YW]]]]]OOX[KYXUZ][:COO]^HbUZCKVVOOnjgfffOnpt~O"].map(c=>(c.charCodeAt()-79)**3),
K=[,448,11043370,328e3,141440,469440,469440];
export default b=>{let S=0,s=64,p,g,t,m,i,k,x,y,X,Y,q;for(;s--;)if(p=b[s])for(g=p>0?1:-1,t=p*g,S+=g*W[t>1?97+t:91+((g<0)*7^s>>3)],k=K[t];k;k&=k-1)for(i=31-Math.clz32(k&-k),x=i%5-2,y=((i/5|0)-2)*g,m=t>1?t:x&1,X=s%8+x,Y=(s>>3)+y;!((X|Y)>>3);X+=x,Y+=y)if(S+=g*W[m*13+6+(q=b[Y*8+X]*g)],q||70>>m&1)break;return S/104}
